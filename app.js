'use strict';
/* Книжная полка – iPad reading app. Plain JS, no build step.
 * Progress lives in the Google Sheet behind the Apps Script back end (backend/Code.gs) and is cached in
 * localStorage, so reading works offline; writes queue up and are sent when there is signal.
 * All content – catalogue, book texts, pictures, placement test – lives in the private Google Drive folder
 * that holds the progress Sheet (sub-folders Книги, Картинки) and comes through the back end with the APP_KEY. Without a connection the public site
 * shows only a lock screen. On a local computer (localhost) it runs against Mock (mock.js) and drive/. */

// ------------------------------------------------------------- basics ---

const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v, d) => (isFinite(parseFloat(v)) ? parseFloat(v) : d);
const yes = v => v === true || v === 'true';
const fmt = n => Number(n).toLocaleString(EN() ? 'en-GB' : 'ru-RU');
const IS_LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

const APP_VERSION = 84; // keep equal to the number in sw.js's CACHE name

// The English copy lives at /polka-en/ (outside this app's scope, so phones keep them as two apps)
// and loads its code from /polka/. It keeps its own storage keys.
const EN_HOME = /^\/polka-en(\/|$)/.test(location.pathname);
const ROOT = EN_HOME ? '/polka/' : '';
const NS = EN_HOME ? 'polka_en_' : 'polka_';

const store = {
  get(k, d) { try { const v = localStorage.getItem(NS + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(NS + k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } },
};

const pad = n => String(n).padStart(2, '0');
function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function today() { return iso(new Date()); }
function parseIso(s) { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); }
function addDays(s, n) { const d = parseIso(s); d.setDate(d.getDate() + n); return iso(d); }
/** Weeks run Monday–Sunday. */
function weekStart(s) { const d = parseIso(s || today()); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); }
function monthsBetween(from, to) {
  const a = parseIso(from), b = parseIso(to);
  return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0);
}
/** Russian plural forms; on her English screens the English forms en1/enN when given. */
function plural(n, one, few, many, en1, enN) {
  if (en1 != null && EN()) return n === 1 ? en1 : enN;
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
}
// Rewards are coins (1 coin was 1 screen minute; the Ledger column is still called mins).
function coinWord(n) { return plural(Math.abs(num(n, 0)), 'монета', 'монеты', 'монет', 'coin', 'coins'); }
function coins(n) { return n + ' ' + coinWord(n); }
const screenOn = () => yes(S().screen_on);
/** 2026-11-21 → 21 ноября 2026 */
function dateRu(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return '';
  if (EN()) return Number(m[3]) + ' ' + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(m[2]) - 1] + ' ' + m[1];
  const M = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  return Number(m[3]) + ' ' + M[Number(m[2]) - 1] + ' ' + m[1];
}
/** When he read a book: «Прочитана 21 ноября 2026» or «Читал с 3 по 21 ноября 2026». */
function readWhen(p) {
  if (!p || !p.finished) return '';
  const a = String(p.started || '').slice(0, 10), b = String(p.finished).slice(0, 10);
  if (!a || a === b) return L('Прочитана ', 'Read on ') + dateRu(b);
  if (EN()) return 'Read from ' + dateRu(a) + ' to ' + dateRu(b);
  return 'Читал с ' + (a.slice(0, 7) === b.slice(0, 7) ? Number(a.slice(8, 10)) : dateRu(a).replace(/ \d{4}$/, a.slice(0, 4) === b.slice(0, 4) ? '' : ' ' + a.slice(0, 4))) + ' по ' + dateRu(b);
}
/** 9 лет 3 мес. */
function ym(m) {
  const y = Math.floor(m / 12), r = m % 12;
  return y + ' ' + plural(y, 'год', 'года', 'лет') + (r ? ' ' + r + ' мес.' : '');
}
/** Same pseudo-random order every time for the same seed. */
function seeded(list, seed) {
  let h = 0; for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) { h = (h * 1103515245 + 12345) >>> 0; const j = h % (i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

let toastTimer;
function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, err ? 6000 : 3000);
}

// ---------------------------------------------------------------- api ---

function cfg() { return store.get('cfg', { api: '', key: '' }); }
function connected() { return !!cfg().api; }

async function api(action, payload, timeoutMs) {
  const c = cfg();
  if (!c.api) {
    if (!IS_LOCAL) throw new Error('Приложение не подключено');
    return Mock.call(action, JSON.parse(JSON.stringify(payload || {})));
  }
  // An optional time limit (used for AI questions, which depend on Google's servers).
  const ctl = timeoutMs && window.AbortController ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : 0;
  let res;
  try {
    res = await fetch(c.api, { method: 'POST', body: JSON.stringify(Object.assign({}, payload, { action, key: c.key })), signal: ctl ? ctl.signal : undefined });
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'TIMEOUT' : e.message);
  } finally { clearTimeout(timer); }
  const j = await res.json();
  if (!j.ok) throw new Error(j.error);
  return j.data;
}

/** Runs an api call, showing errors as a toast. Returns undefined on failure. */
async function run(action, payload) {
  try { return await api(action, payload); } catch (e) { toast(/fetch|network|load/i.test(e.message) ? (D && EN() ? 'No connection. Please try again when you are online.' : 'Нет связи. Попробуй ещё раз, когда будет интернет.') : (D && EN() && /Wrong PIN/.test(e.message) ? 'Wrong PIN' : e.message), true); }
}

let D = store.get('cache', null); // everything from bootstrap
const UI = { genre: 'all', len: 'all', shelfSort: 'recent', pin: '', parentOk: false, check: {}, bz: null, r: null, chat: null, test: null };

function S() { return (D && D.settings) || {}; }
/** Her one-chapter stories: the questions finish the story at once. Longer books (adapted classics) go chapter by chapter, like his. */
function enShort(b) { return EN() && (!b || (b.chapters || 1) <= 1); }
function saveCache() { store.set('cache', D); }

/* Writes go into an outbox first (so nothing is lost without wifi) and are sent in order.
   Each op is applied to the local copy straight away. */
const KEYS = { Progress: 'book_id', Checks: 'id', Words: 'key', Ledger: 'id', Bugs: 'id', Texts: 'id', Drills: 'id', Forsazh: 'id' };
const LOCAL = { Progress: 'progress', Checks: 'checks', Words: 'words', Ledger: 'ledger', Bugs: 'bugs', Texts: 'texts', Drills: 'drills', Forsazh: 'forsazh' };
const OUTBOX = store.get('outbox', []);

function save(ops, settings) {
  (ops || []).forEach(op => {
    const list = D[LOCAL[op.t]] || (D[LOCAL[op.t]] = []);
    op.rows.forEach(r => {
      const i = list.findIndex(x => String(x[KEYS[op.t]]) === String(r[KEYS[op.t]]));
      if (i < 0) list.push(Object.assign({}, r)); else list[i] = Object.assign({}, list[i], r);
    });
  });
  Object.assign(D.settings, settings || {});
  saveCache();
  OUTBOX.push({ ops: ops || [], settings: settings || null });
  store.set('outbox', OUTBOX);
  flush();
}

async function flush() {
  if (flush.on || !OUTBOX.length) return;
  flush.on = true;
  try {
    while (OUTBOX.length) {
      const res = await api('save', OUTBOX[0]);
      OUTBOX.shift();
      store.set('outbox', OUTBOX);
      if (!OUTBOX.length && res) { D = res; saveCache(); }
    }
  } catch (e) { /* no signal – try again later */ } finally { flush.on = false; }
}
window.addEventListener('online', () => { flush(); flushPages(); });

const rid = () => 'r' + Math.random().toString(36).slice(2, 9);
function ledger(kind, mins, ref, note) {
  return { t: 'Ledger', rows: [{ id: rid(), date: today(), kind, mins, ref: ref || '', note: note || '' }] };
}

// ----------------------------------------------------------- content ---

let BOOKS = {}, AUTHORS = {}, LIB_ORDER = [], CASES = [], SECRETS = {};
function useCatalog(c) {
  BOOKS = c.books || {}; AUTHORS = c.authors || {}; LIB_ORDER = c.order || Object.keys(BOOKS);
  CASES = c.cases || []; SECRETS = c.secrets || {};
}
useCatalog(store.get('catalog', {}));

/* Content files (books, placement test) and pictures are kept in the browser's cache storage after the
   first download, so a book that has been opened once reads without wifi. */
const CACHE_NAME = 'polka-content-v1';
const cacheKey = name => location.origin + '/__content/' + (EN_HOME ? 'en/' : '') + name; // the two apps share one origin
// Cache storage can be missing or stall (private browsing, some test browsers): give up after a moment.
let cacheOk = typeof caches !== 'undefined';
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('slow')), ms))]);
async function cacheGet(name) {
  if (!cacheOk) return null;
  try { const c = await within(caches.open(CACHE_NAME), 1500); const r = await within(c.match(cacheKey(name)), 1500); return r || null; } catch (e) { cacheOk = false; return null; }
}
async function cachePut(name, response) {
  if (!cacheOk) return;
  try { const c = await within(caches.open(CACHE_NAME), 1500); await c.put(cacheKey(name), response); } catch (e) { cacheOk = false; }
}

const JSONCACHE = {};
async function content(name, fresh) {
  if (JSONCACHE[name] && !fresh) return JSONCACHE[name];
  try {
    const data = await api('content', { name });
    JSONCACHE[name] = data;
    cachePut(name, new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }));
    return data;
  } catch (e) {
    const r = await cacheGet(name);
    if (r) { JSONCACHE[name] = await r.json(); return JSONCACHE[name]; }
    throw e;
  }
}
async function loadBook(id) {
  const b = BOOKS[id];
  if (!b || !b.ready) throw new Error(L('Эту книгу я ещё готовлю', 'This story is not ready yet'));
  return content(id + '.json');
}
function bookNow(id) { return JSONCACHE[id + '.json'] || null; }

/* Pictures: <img data-asset="name"> gets its src filled in after render (from the cache, or in small batches
   from Drive). */
const ASSETS = {};
async function hydrate() {
  const imgs = [...document.querySelectorAll('img[data-asset]')].filter(i => !i.getAttribute('src'));
  if (!imgs.length) return;
  const need = [...new Set(imgs.map(i => i.dataset.asset))];
  const missing = [];
  for (const name of need) {
    if (ASSETS[name]) continue;
    const r = await cacheGet('img/' + name);
    if (r) ASSETS[name] = URL.createObjectURL(await r.blob()); else missing.push(name);
  }
  const fill = () => document.querySelectorAll('img[data-asset]').forEach(i => { if (!i.getAttribute('src') && ASSETS[i.dataset.asset]) i.src = ASSETS[i.dataset.asset]; });
  fill();
  for (let k = 0; k < missing.length; k += 6) {
    let got;
    try { got = await api('assets', { names: missing.slice(k, k + 6) }); } catch (e) { return; }
    for (const name of Object.keys(got)) {
      const v = got[name];
      if (!v) continue;
      if (/^data:/.test(v)) {
        const blob = await (await fetch(v)).blob();
        cachePut('img/' + name, new Response(blob));
        ASSETS[name] = URL.createObjectURL(blob);
      } else ASSETS[name] = v; // demo mode: a plain file URL
    }
    fill();
  }
}
/** Gets every picture in names ready to show (cached, or from Drive 6 per call, 3 calls at a time) and decoded,
 *  calling progress(done, total) as they arrive. Resolves to true when all are ready. */
async function fetchAssets(names, progress) {
  names = [...new Set(names)];
  let done = 0;
  const tick = () => { done++; if (progress) progress(done, names.length); };
  const decode = url => new Promise(res => { const im = new Image(); im.onload = im.onerror = () => res(); im.src = url; if (im.decode) im.decode().then(res, res); });
  const missing = [];
  for (const name of names) {
    if (!ASSETS[name]) { const r = await cacheGet('img/' + name); if (r) ASSETS[name] = URL.createObjectURL(await r.blob()); }
    if (ASSETS[name]) { await decode(ASSETS[name]); tick(); } else missing.push(name);
  }
  const batches = [];
  for (let k = 0; k < missing.length; k += 6) batches.push(missing.slice(k, k + 6));
  let ok = true;
  const worker = async () => {
    while (batches.length) {
      const b = batches.shift();
      let got;
      try { got = await api('assets', { names: b }, 60000); } catch (e) { ok = false; return; }
      for (const name of b) {
        const v = got[name];
        if (!v) { ok = false; continue; }
        if (/^data:/.test(v)) {
          const blob = await (await fetch(v)).blob();
          cachePut('img/' + name, new Response(blob));
          ASSETS[name] = URL.createObjectURL(blob);
        } else ASSETS[name] = v; // demo mode: a plain file URL
        await decode(ASSETS[name]);
        tick();
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return ok;
}
const asset = (name, attrs) => name ? '<img data-asset="' + esc(name) + '" alt="" ' + (attrs || '') + '>' : '';

async function load() {
  if (!connected() && !IS_LOCAL) { render(); return; }
  try {
    const [fresh, cat] = await Promise.all([api('bootstrap', {}), api('content', { name: 'catalog.json' })]);
    // This copy is connected to the other profile's back end (an invite link opened in the wrong app):
    // hand the connection to the app it belongs to and ask for this app's own link.
    const isEn = (fresh.settings || {}).lang === 'en';
    if (isEn !== EN_HOME && connected()) { // (demo mode has no connection)
      try {
        const other = EN_HOME ? 'polka_' : 'polka_en_';
        if (!localStorage.getItem(other + 'cfg')) localStorage.setItem(other + 'cfg', localStorage.getItem(NS + 'cfg'));
        ['cfg', 'cache', 'catalog', 'outbox'].forEach(k => localStorage.removeItem(NS + k));
      } catch (e) { /* ignore */ }
      D = null;
      $('#view').innerHTML = '<div class="page"><div class="card stack">' + (EN_HOME
        ? '<b>This app was connected to Andrei’s bookshelf.</b><span>Please open Larisa’s invite link again.</span>'
        : '<b>Это приложение было подключено к английскому профилю (Ларисы).</b><span>Открой ссылку-приглашение Андрея ещё раз — и всё вернётся.</span>') + '</div></div>';
      return;
    }
    useCatalog(cat);
    store.set('catalog', cat);
    // A parent reset his record: forget this device's own activity and unsent changes too.
    const resetAt = (fresh.settings || {}).reset_at || '';
    if (resetAt && store.get('reset_at', '') !== resetAt) {
      ['stats', 'secrets', 'tries'].forEach(k => store.set(k, {}));
      store.set('pagebuf', []);
      try { Object.keys(localStorage).filter(k => k.indexOf(NS + 'pos_') === 0).forEach(k => localStorage.removeItem(k)); } catch (e) { /* ignore */ }
      OUTBOX.length = 0; store.set('outbox', OUTBOX);
      UI.check = {}; UI.test = null;
      store.set('reset_at', resetAt);
    }
    if (!OUTBOX.length) { const keep = wKeepLocal(fresh); D = fresh; saveCache(); if (keep.length) save([{ t: 'Texts', rows: keep }]); }
    flush();
  } catch (e) {
    if (!D || !Object.keys(BOOKS).length) { $('#view').innerHTML = '<div class="page"><div class="card">Не получилось загрузить данные. Проверь интернет и открой приложение ещё раз.<br><br><span class="small muted">' + esc(e.message) + '</span></div></div>'; return; }
  }
  render();
}

// --------------------------------------------------------- derived ---

function balance() { return (D.ledger || []).reduce((a, r) => a + num(r.mins, 0), 0); }
function pendingReq() { return (D.requests || []).find(r => r.status === 'pending'); }
function progressOf(id) { return (D.progress || []).find(p => p.book_id === id); }
function isDone(id) { const p = progressOf(id); return !!(p && p.status === 'done'); }
function doneRows() { return (D.progress || []).filter(p => p.status === 'done'); }
function doneIds() { return doneRows().map(p => p.book_id); }
function passedCh(id) { const p = progressOf(id); return p ? num(p.chapters_passed, 0) : 0; }
function chapterChecks() { return (D.checks || []).filter(c => c.book_id !== 'blitz' && c.chapter !== 'final'); }
/* His level shown by the books he reads: the highest book age A at which at least 4 chapter checks of books
   for A+ were passed at the FIRST try, three times out of four. Passing some first tries in books a year
   harder adds up to half a year. Only ever used to raise his level, never to lower it. */
function evidenceMonths(checks) {
  const seen = new Set();
  const first = (checks || chapterChecks()).filter(c => { const k = c.book_id + ':' + c.chapter; if (seen.has(k)) return false; seen.add(k); return true; })
    .map(c => ({ age: num((BOOKS[c.book_id] || {}).age, 0), ok: num(c.score, 0) >= passMark(num(c.total, 0)) && num(c.total, 0) > 0 }))
    .filter(x => x.age);
  const rate = A => { const xs = first.filter(x => x.age >= A); return xs.length ? { n: xs.length, r: xs.filter(x => x.ok).length / xs.length } : { n: 0, r: 0 }; };
  let best = 0;
  for (let A = 6; A <= 16; A++) { const x = rate(A); if (x.n >= 4 && x.r >= 0.75) best = A; }
  if (!best) return 0;
  const up = rate(best + 1);
  return best * 12 + (up.n >= 2 ? Math.floor(6 * up.r) : 0);
}
function placed() { return !!S().placement_date; }
/* Level checks: the vocabulary test every 3 months, with words he has not seen. The new test is due at once
   for anyone placed with the old one. */
const LEVEL_EVERY = 90;
function levelDueIn() { return placed() ? LEVEL_EVERY - Math.round((parseIso(today()) - parseIso(S().placement_date)) / 864e5) : 0; }
function levelDue() { return placed() && (!num(S().vt_count, 0) || levelDueIn() <= 0); }
function levelHistory() { try { return JSON.parse(S().level_history || '[]'); } catch (e) { return []; } }
const LEVEL_REWARD = 10;
function calibrated() { return placed() || chapterChecks().filter(c => yes(c.passed)).length >= 3; }
/** His language age in months: what the vocabulary test (every 3 months, words independent of his books) measured.
 *  Chapters, Блиц and writing do not move it: they show effort («Начитанность»), not level. */
function langMonths() { return num(S().lang_months, 111); }
/** How far it is to the next level check (0..1), shown instead of a progress bar that reading used to fill. */
function levelWait() { return placed() ? Math.max(0, Math.min(1, 1 - levelDueIn() / LEVEL_EVERY)) : 0; }
function hisMonths() { return S().dob ? monthsBetween(S().dob, today()) : 120; }
function wpm() { return num(S().wpm, 150); }
function aiOn() { return yes(S().ai_enabled); }
/** Questions left today; Infinity when the parent set no limit of our own (0) — then only Google's limit applies. */
function aiLeft() { const s = S(); return num(s.ai_per_day, 0) <= 0 ? Infinity : num(s.ai_per_day, 0) - (s.ai_used_date === today() ? num(s.ai_used, 0) : 0); }
function aiLeftHtml(style) { return aiLeft() === Infinity ? '' : `<span class="small" style="margin-left:auto;${style}">${L('Вопросов сегодня: ', 'Questions left today: ')}${aiLeft()}</span>`; }

// Difficulty: harder books pay more (capped at +25%), easier ones less. More than 2 years above: "later".
const MULT = { '-2': 0.75, '-1': 0.9, '0': 1, '1': 1.15, '2': 1.25 };
// Her stories carry a CEFR level instead of an age; nothing is locked or weighted for her.
function ageDiff(b) { return EN() ? 0 : b.age - Math.floor(langMonths() / 12); }
function tooHard(b) { return ageDiff(b) > 2; }
function mult(b) { return MULT[String(Math.max(-2, Math.min(2, ageDiff(b))))]; }
const ru = x => String(x).replace('.', ',');
function readMins(words, b) { return words / wpm() * num(S().ratio, 0.5) * mult(b); }
function chMins(b, words) { return Math.max(1, Math.round(readMins(words, b))); }
function bookMins(b) { return Math.round(readMins(b.words, b)); }
function finalMins(b) { return Math.round(bookMins(b) * num(S().final_pct, 50) / 100); }
// A printed page of a Russian children's book holds about 230 words.
function pagesOf(b) { const n = num(b.words, 0) / 230; return n < 10 ? Math.max(1, Math.round(n)) : Math.round(n / 5) * 5; }
function pagesText(b) { return '≈ ' + pagesOf(b) + L(' стр.', ' pages'); }
function readHours(b) {
  const m = b.words / wpm();
  return m < 60 ? '≈ ' + Math.max(5, Math.round(m / 5) * 5) + L(' мин чтения', ' min reading') : '≈ ' + L(ru(Math.round(m / 30) / 2), String(Math.round(m / 30) / 2)) + L(' ч чтения', ' h reading');
}
function levelChip(b) {
  if (EN()) return '<span class="lvl eq">' + esc(b.level || '') + (EN_LEVEL[b.level] ? ' · ' + EN_LEVEL[b.level] : '') + '</span>';
  const d = ageDiff(b);
  if (d > 2) return '<span class="lvl later">' + b.age + '+ лет</span>';
  return '<span class="lvl ' + (d > 0 ? 'up' : d < 0 ? 'down' : 'eq') + '">' + b.age + '+ лет · ×' + ru(mult(b)) + '</span>';
}

/* Word coverage: the share of a book's running words he probably knows, from the placement test
   (how much of each frequency band he knows) and the book's band profile. 98% = easy, 95% = with effort. */
function vocabBands() { try { const v = JSON.parse(S().vocab_bands || 'null'); return Array.isArray(v) ? v : null; } catch (e) { return null; } }
function coverage(b) {
  const p = vocabBands();
  if (!p || !b.bands) return null;
  return b.bands.reduce((a, share, i) => a + share * (p[i] == null ? 0 : p[i]), 0);
}
const pct = x => ru(Math.round(x * 1000) / 10) + '%';

/** Words read in passed chapter checks over the last 90 days → reader title. */
function words90() {
  const from = addDays(today(), -90);
  return (D.checks || []).filter(c => yes(c.passed) && c.book_id !== 'blitz' && c.date >= from).reduce((a, c) => a + num(c.words, 0), 0);
}
function rankIdx(w) { let r = 0; RANKS.forEach((k, i) => { if (w >= k.min) r = i; }); return r; }

function authorOf(b) { return AUTHORS[b.author] || { name: b.author || '', short: b.author || '', years: '', bio: '' }; }
function coverHtml(b, w, h, fs) {
  if (b.cover) return asset(b.cover, 'class="cover" style="width:' + w + ';height:' + h + 'px"');
  return '<div class="cloth" style="width:' + w + ';height:' + h + 'px;background:' + (b.color || '#5B6475') + ';font-size:' + fs + 'px">' + esc(b.short || b.title) + '</div>';
}

/** Pass mark: three quarters of the questions, rounded up (6 of 8 for the final check). */
function passMark(total) { return Math.ceil(total * (EN() ? 0.6 : 0.75)); }
/** How many times he has restarted this check (each restart draws new questions). */
function tries(key) { return (store.get('tries', {}) || {})[key] || 0; }
/** A copy of arr in an order fixed by seed. */
function seeded(arr, seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; const j = h % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Answer options are written right-answer-first; this rotates them the same way every time.
function shuffle(opts, key) {
  let h = 0; for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 997;
  const k = h % opts.length;
  return { opts: opts.slice(k).concat(opts.slice(0, k)), a: (opts.length - k) % opts.length };
}
const TOKEN = /\{(\w+)\|([^}]+)\}/g;
function hardIds(ch) {
  const ids = [];
  ch.blocks.forEach(bl => { if (typeof bl === 'string') bl.replace(TOKEN, (m, id) => { if (ids.indexOf(id) < 0) ids.push(id); return m; }); });
  return ids;
}

/* Daily activity kept on this device: pages, reading seconds, hours of the day, hearts, Блиц details.
   Used for quests and achievements. */
function stats() { return store.get('stats', {}); }
function bump(field, n) {
  const s = stats(), t = today();
  s[t] = s[t] || {};
  s[t][field] = (s[t][field] || 0) + (n == null ? 1 : n);
  store.set('stats', s);
}
function bumpHour() {
  const s = stats(), t = today(), h = new Date().getHours();
  s[t] = s[t] || {};
  s[t].hours = s[t].hours || {};
  s[t].hours[h] = (s[t].hours[h] || 0) + 1;
  store.set('stats', s);
}
const readDay = d => (d.pages || 0) >= 3;

// ------------------------------------------------------------- words ---

function wordRow(key) { return (D.words || []).find(w => w.key === key); }
// The same word in another book is the same word: matched by its base form.
const baseKey = b => String(b || '').trim().toLowerCase().replace(/ё/g, 'е');
function wordByBase(base) { const k = baseKey(base); return (D.words || []).find(w => w.book_id !== 'case' && baseKey(w.base) === k); }
/** His row for a glossary word: this book's own, or the same base from another book. */
function wordFor(bookId, wid, g) { return wordRow(bookId + ':' + wid) || (g && !g.g ? wordByBase(g.base) : null); }
/** Bases he has shown he knows (resting or learned): no underline for them in other books. */
function knownBases() { return new Set((D.words || []).filter(w => w.book_id !== 'case' && (w.st === 'archived' || w.st === 'learned')).map(w => baseKey(w.base))); }
function newWord(bookId, id, base, src) {
  return { key: bookId + ':' + id, book_id: bookId, word_id: id, base, st: 'learning', s: 0, due: today(), misses: 0, src, added: today(), last: '' };
}
/** After a right answer: 1 → tomorrow, 2 → in 3 days, 3 → rests for a month.
 *  A word he never tapped and gets right the first time rests for a month straight away. */
function rightAnswer(w) {
  if (w.st === 'archived') return { st: 'learned', s: 3, due: '', last: today() };
  if (w.src === 'book' && w.st === 'learning' && !num(w.s, 0) && !num(w.misses, 0)) return { st: 'archived', s: 3, due: addDays(today(), 30), last: today() };
  const s = num(w.s, 0) + 1;
  return s >= 3 ? { st: 'archived', s: 3, due: addDays(today(), 30), last: today() } : { s, due: addDays(today(), s === 1 ? 1 : 3), last: today() };
}
function wrongAnswer(w) { return { st: 'learning', s: 0, due: today(), misses: num(w.misses, 0) + 1, last: today() }; }

// ------------------------------------------------------------ router ---

const VIEWS = {};
function route() {
  const h = location.hash.replace(/^#\/?/, '') || 'home';
  const [path, qs] = h.split('?');
  const parts = path.split('/');
  return { name: parts[0], a: decodeURIComponent(parts[1] || ''), b: decodeURIComponent(parts[2] || ''), q: new URLSearchParams(qs || '') };
}
const TABS = ['home', 'library', 'quests', 'collection', 'me'];

function render() {
  const r = route();
  if (r.name === 'connect') return connectFromLink(r.q);
  if (!connected() && !IS_LOCAL) { $('#tabs').hidden = true; $('#view').innerHTML = VIEWS.lock(); return; }
  if (!D) return;
  if (EN() && yes(S().en_pin) && !UI.enOk) {
    $('#tabs').hidden = true;
    if (String(UI.pinMode).indexOf('en') !== 0) { UI.pin = ''; UI.pinMode = S().pin_set ? 'en-enter' : 'en-new'; }
    drawPin();
    return;
  }
  if (EN()) useEnglishRules();
  const view = (EN() && EN_VIEWS[r.name]) || VIEWS[r.name] || VIEWS.home;
  if (r.name !== 'read') leaveReader();
  if (r.name !== 'mread') UI.m = null;
  // A parent's trial test is forgotten as soon as they leave it, so he never sees it.
  if (r.name !== 'test' && UI.test && UI.test.trial) { UI.test = null; UI.testTry = false; }
  const tabs = $('#tabs');
  tabs.hidden = TABS.indexOf(r.name) < 0;
  if (EN()) tabs.querySelectorAll('a').forEach(a => { const t = TAB_EN[a.dataset.tab], n = a.lastChild; if (t && n && n.nodeType === 3) n.textContent = t; });
  tabs.querySelectorAll('a').forEach(a => a.classList.toggle('on', a.dataset.tab === r.name));
  const out = view(r);
  const at = location.hash;
  if (out instanceof Promise) out.then(html => { if (html != null && location.hash === at) { $('#view').innerHTML = html; afterRender(r); } });
  else { $('#view').innerHTML = out; afterRender(r); }
}
function afterRender(r) {
  if (r.name === 'read') layoutReader(true);
  if (r.name === 'mread') { mAttach(); mShow(); }
  document.querySelectorAll('.wpin, .wauto').forEach(wGrow);
  wSyncBack();
  hydrate();
}
window.addEventListener('hashchange', () => { if (typeof TTS !== 'undefined' && TTS.on) ttsStop(); closeSheet(); render(); window.scrollTo(0, 0); });

const ICON = {
  back: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>',
  speak: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  unlock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/></svg>',
  bolt: '<svg width="20" height="20" viewBox="0 0 24 24" fill="#F0A42C"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
  coin: '<svg width="26" height="26" viewBox="0 0 26 26"><circle cx="13" cy="13" r="12" fill="#F0A42C"/><circle cx="13" cy="13" r="8.5" fill="none" stroke="#B8740F" stroke-width="1.6"/><path d="M13 7.6l1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z" fill="#B8740F"/></svg>',
};
/** Her English screens reuse his reader, check and Блиц: the same screens with English words. */
const L = (ru, en) => (EN() ? en : ru);
const EN_LEVEL = { A2: 'Warm-up', 'A2+': 'Step up', B1: 'Your level', 'B1+': 'A stretch', B2: 'Challenge' };
const TAB_EN = { home: 'Shelf', library: 'Library', quests: 'Quests', collection: 'Collection', me: 'My level' };
const info = key => '<button class="info" data-act="info" data-k="' + key + '" aria-label="' + L('Подробнее', 'More') + '">i</button>';
const backBtn = to => '<a class="icon-btn" href="#/' + to + '" aria-label="' + L('Назад', 'Back') + '">' + ICON.back + '</a>';

const INFO_EN = {
  lock: 'A story you have started stays on your shelf until you finish it. Your family can change it earlier.',
  mult: 'Stories are sorted by level: Warm-up (A2), Step up (A2+) and Your level (B1 and up). Every story pays coins for reading it and for finishing it.',
  level: 'Your level on the European scale (A1 to C2), from your vocabulary test. It grows as you finish stories and learn new words. Every three months there is a level check. Your level never goes down.',
  ranks: 'Your title counts the words you read in the last 3 months. If you stop reading it can go down, and it comes back up when you return to your stories.',
  bingo: 'Every story you finish stamps one matching square. A full row pays +10 coins, the whole card +30 coins. Then you can start a new card with different squares.',
  blitz: 'Up to 20 questions in 2 minutes, with words from your stories: the underlined ones and the ones you tapped. A word is learned after three right answers on different days: its meaning, the word in a sentence, the word from its meaning. A wrong answer and the word starts again, and it comes back later in the same round. After three answers the word rests for a month, then one more check.',
  quiz: 'A few questions about the story and two about the underlined words. You need 3 out of 5 right. If it does not go well, read the story again and try once more: the questions will be different.',
  final: 'The final check is about the whole story.',
  quests: 'Every day there are three new quests and every week two weekly ones. Combo: do all three quests of the day.',
  cover: 'How many of the words in a story you probably know.',
  ai: 'Talk about the story in simple English. You can ask what a word means, ask for a simple explanation of a page, or ask it to discuss the story with you: it asks you questions and you answer. It does not tell you the ending before you get there.',
};
const INFO = {
  lock: 'Начатую книгу нужно дочитать, прежде чем начать следующую. Сменить её раньше можно с разрешения родителя.',
  mult: 'Книги разложены по возрасту: для какого возраста они обычно у носителей языка. Книга выше твоего уровня даёт больше монет, до ×1,25; ниже — меньше, до ×0,75. Слишком сложные откроются, когда твой уровень вырастет.',
  level: 'Это возраст ребёнка, для которого русский родной и который знает столько же слов, сколько ты. Его меряет тест словаря раз в три месяца: слова в нём не из твоих книг, и ты сравниваешься с русскими школьниками, которые проходили те же слова. Между тестами уровень не меняется — а всё, что ты читаешь и учишь, покажет следующий тест. Уровень никогда не опускается.',
  cover: 'Сколько слов из книги ты, скорее всего, знаешь — по тесту на уровень. Имена героев не считаются. Чем больше, тем легче читать.',
  ranks: 'Звание считается по словам, прочитанным за последние 3 месяца. Если перестать читать, оно может опуститься — и снова подняться, когда вернёшься к книгам.',
  bingo: 'Каждая прочитанная книга закрывает одну подходящую клетку. Ряд, столбец или диагональ — +10 монет, вся карточка — +30 монет. Потом можно начать новую карточку с другими клетками.',
  blitz: 'В раунде до 20 вопросов на 2 минуты: сначала слова на сегодня, потом повторение других твоих слов. Слово уходит из списка после трёх верных ответов в разные дни: значение, слово в предложении, слово по значению. Ошибка — и слово начинает заново и вернётся ещё в этом раунде. После трёх ответов слово отдыхает месяц, потом одна проверка.',
  en_quiz: 'A few questions about the story and two about the underlined words. If it does not go well, read the story again and try once more: the questions will be different.',
  en_blitz: 'Up to 20 questions in 2 minutes, with words from your stories: the underlined ones and the ones you tapped. A word is learned after three right answers on different days: its meaning, the word in a sentence, the word from its meaning. A wrong answer and the word starts again.',
  quiz: 'Чем длиннее глава, тем больше вопросов. Для зачёта нужно три четверти верных ответов. Если не получилось, можно перечитать главу и попробовать ещё раз — вопросы будут другие.',
  final: 'Финальная проверка по всей книге: нужно 6 верных из 8.',
  ai: 'Можно спросить о том, что ты уже прочитал: что значит слово или фраза, почему герой так поступил. Ответы не рассказывают, что будет дальше.',
  quests: 'Каждый день — три новых задания, каждую неделю — два недельных. Комбо — если сделать все три задания дня.',
};

// -------------------------------------------------------------- lock ---

VIEWS.lock = () => `<div class="page full" style="max-width:560px;padding-top:120px">
  <div style="font-size:34px;font-weight:700">Книжная полка</div>
  <div class="card stack" style="gap:14px">
    <div style="font-size:18px;line-height:1.5">Чтобы открыть полку, нужна ссылка-приглашение. Её присылает родитель.</div>
    <details><summary class="small muted" style="cursor:pointer">Для родителей: подключить вручную</summary>
      <div class="stack" style="margin-top:12px">
        <input class="field" id="cfgApi" placeholder="Ссылка-приглашение или адрес веб-приложения (…/exec)">
        <input class="field" id="cfgKey" placeholder="APP_KEY">
        <button class="btn small" data-act="connect" style="align-self:flex-start">Подключить</button></div></details>
  </div></div>`;

// -------------------------------------------------------------- home ---

function demoBanner() {
  return connected() ? '' : '<div class="demo">' + L('Демо-режим на этом компьютере. PIN для родителей — 1234.', 'Demo mode on this computer. Family PIN: 1234.') + '</div>';
}
function shortlist() { return String(S().shortlist || '').split(',').filter(id => BOOKS[id]); }

VIEWS.home = () => {
  const s = S();
  const bal = balance(), pend = pendingReq();
  const cur = BOOKS[s.cur_book];
  const w90 = words90(), ri = rankIdx(w90), R = RANKS[ri], N = RANKS[ri + 1];
  const cal = calibrated();
  const langPct = cal ? levelWait() : chapterChecks().filter(c => yes(c.passed)).length / 3;
  const EL = EN() ? enLevelInfo() : null;
  const tracks = `
    <div class="grid2">
      <a class="track" href="#/me"><div class="badge" style="background:#121826;color:#F0A42C">${EN() ? (placed() ? EL.c[1] : '?') : cal ? Math.floor(langMonths() / 12) : '?'}</div>
        <div class="grow"><div class="row" style="gap:8px;align-items:baseline"><span class="tiny muted">${L('Язык', 'English')}</span><b>${EN() ? (placed() ? EL.c[2] : 'after the level test') : cal ? ym(langMonths()) : 'после 3 проверок'}</b></div>
        <div class="bar amber" style="margin-top:8px"><i style="width:${Math.round((EN() ? EL.pct : langPct) * 100)}%"></i></div></div></a>
      <a class="track" href="#/me"><div class="badge" style="background:${R.bg};color:${R.ink}">${ri + 1}</div>
        <div class="grow"><div class="row" style="gap:8px;align-items:baseline"><span class="tiny muted">${L('Начитанность', 'Reading')}</span><b>${R.name}</b></div>
        <div class="bar" style="margin-top:8px"><i style="width:${N ? Math.round((w90 - R.min) / (N.min - R.min) * 100) : 100}%"></i></div></div></a>
    </div>`;

  let current;
  if (cur) {
    const passed = passedCh(s.cur_book);
    const allPassed = passed >= (cur.chapters || 1);
    const segs = Array.from({ length: cur.chapters || 1 }, (_, i) => '<i class="' + (i < passed ? 'done' : i === passed ? 'now' : '') + '"></i>').join('');
    const nextCh = Math.min(passed + 1, cur.chapters || 1);
    const bookData = bookNow(s.cur_book);
    const chData = bookData && bookData.chapters[nextCh - 1];
    const line = enShort(cur) ? esc(cur.level || '') + ' · ' + fmt(cur.words) + ' words · ' + readHours(cur).replace('≈ ', 'about ') : allPassed ? L('Все главы пройдены · осталась финальная проверка', 'All chapters done · the final check is left')
      : L('Глава ', 'Chapter ') + nextCh + L(' из ', ' of ') + cur.chapters + (chData && chData.title ? ' · ' + esc(chData.title) : '');
    const chPay = chData ? chMins(cur, chData.words) : Math.max(1, Math.round(readMins(cur.words / (cur.chapters || 1), cur)));
    current = `
      <section class="card big current">
        <a href="#/book/${s.cur_book}" aria-label="${L('О книге', 'About the story')}">${coverHtml(cur, '150px', 216, 18)}</a>
        <div class="grow stack" style="gap:8px">
          <div class="row" style="align-items:flex-start;gap:8px">
            <a class="grow" href="#/book/${s.cur_book}" style="font-size:28px;font-weight:700;line-height:1.15">${esc(cur.title)}</a>
            <button class="lockbtn ${yes(s.locked) ? '' : 'open'}" data-act="info" data-k="lock" aria-label="${L('Почему книга закреплена', 'Why this story stays')}">${yes(s.locked) ? ICON.lock : ICON.unlock}</button>
          </div>
          <div class="muted">${esc(authorOf(cur).short)}</div>
          <div style="line-height:1.45;color:var(--ink2)">${esc(cur.oneLiner || '')}</div>
          <div class="segs" style="margin-top:8px">${segs}</div>
          <div class="small muted">${line}</div>
          <div class="row" style="margin-top:auto;padding-top:6px;gap:16px">
            ${cur.ready ? (allPassed
              ? `<a class="btn" href="#/check/${s.cur_book}/final">${L('Финальная проверка', 'Final check')}</a>`
              : `<a class="btn" href="#/read/${s.cur_book}/${nextCh}">${passed ? L('Читать главу ', 'Read chapter ') + nextCh : L('Читать', 'Read')}</a>`)
              : '<span class="muted">' + L('Книгу ещё готовлю', 'Coming soon') + '</span>'}
            <div class="stack" style="gap:2px">
              ${allPassed || enShort(cur) ? '' : `<b style="font-size:15px">+${coins(chPay)}${L(' за главу', ' for the chapter')}</b>`}
              <span class="small" style="color:var(--amber-ink);font-weight:600">+${enShort(cur) ? coins(chPay + finalMins(cur)) + ' for this story' : coins(finalMins(cur)) + L(' за всю книгу', ' for the whole book')}</span>
            </div>
          </div>
        </div>
      </section>`;
    if (cur.ready && !bookData) loadBook(s.cur_book).then(() => { if (route().name === 'home') render(); }).catch(() => {});
  } else {
    current = '<section class="card big stack"><b style="font-size:20px">' + L('Выбери, что читать', 'Choose what to read') + '</b><div class="muted">' + L('Отметь книги ♡ в библиотеке и выбери одну.', 'Mark stories with ♡ in the library and choose one.') + '</div><a class="btn" href="#/library" style="align-self:flex-start">' + L('Библиотека', 'Library') + '</a></section>';
  }

  const short = shortlist().filter(id => id !== s.cur_book);
  const shortHtml = short.length ? '<div class="row" style="gap:14px;overflow-x:auto;padding-bottom:4px">' + short.map(id => {
    const b = BOOKS[id];
    return `<a class="shortcard ${s.next_book === id ? 'next' : ''}" href="#/book/${id}">${coverHtml(b, '118px', 170, 14)}
      <b style="font-size:14px;line-height:1.25">${esc(b.short)}</b>${s.next_book === id ? '<span class="tiny" style="color:var(--blue);font-weight:700">' + L('✓ Следующая', '✓ Next') + '</span>' : ''}</a>`;
  }).join('') + '</div>' : '<a class="empty" href="#/library">' + L('♡ Отмечай книги в библиотеке', '♡ Mark stories you want to read in the library') + '</a>';

  const due = dueCount();
  const q = questList(), qDone = q.filter(x => x.p >= x.n).length, nextQ = q.find(x => x.p < x.n);
  return `<div class="page">
    ${demoBanner()}
    <header class="head"><h1>${L('Книжная полка', enName() ? 'Hello, ' + esc(enName()) : 'My bookshelf')}</h1>
      <div class="coin">${ICON.coin}<b>${bal}</b><span class="muted">${coinWord(bal)}${pend ? ' · ' + pend.mins + ' ждут' : ''}</span></div>
      ${screenOn() ? `<button class="btn small dark" data-act="redeem" ${pend || bal < 15 ? 'disabled' : ''}>Потратить</button>` : mangaOn() ? '<a class="btn small dark" href="#/manga">Потратить</a>' : ''}
    </header>
    ${tracks}
    ${drBlocks() ? fzTile() : ''}
    ${EN() ? enTestCard() : !placed() ? `<a class="card row" href="#/test" style="gap:14px"><span style="font-size:28px">🧭</span><div class="grow"><b>Тест на уровень · 6 минут</b><div class="small muted">Узнай, какие книги тебе по силам</div></div><span class="pill">Начать ›</span></a>`
      : levelDue() ? `<a class="card row" href="#/test" style="gap:14px"><span style="font-size:28px">🧭</span><div class="grow"><b>${vtRecal() ? 'Новый тест словаря' : 'Проверка уровня'} · 6 минут · +${coins(LEVEL_REWARD)}</b><div class="small muted">${vtRecal() ? 'Точнее прежнего: слова сравниваются с ответами русских школьников' : 'Прошло три месяца — посмотрим, насколько ты вырос'}</div></div><span class="pill">Начать ›</span></a>` : ''}
    ${current}
    <section class="stack" style="gap:12px">
      <div class="row"><h2 class="grow" style="margin:0">${L('Хочу прочитать', 'Want to read')}</h2><a class="pill" href="#/library">${L('Библиотека ›', 'Library ›')}</a></div>
      ${shortHtml}
    </section>
    <div class="grid2">
      <a class="tile dark" href="#/blitz"><div class="t">${ICON.bolt}${L('Блиц', 'Blitz')}</div><div style="color:var(--dark-muted)">${due ? L('На сегодня ', 'For today: ') + due : L('На сегодня всё', 'All done for today')}</div>${bzHomeLine()}</a>
      <a class="tile light" href="#/quests"><div class="t">${L('Задания', 'Quests')}<span class="small muted" style="margin-left:auto">${qDone}${L(' из ', ' of ')}${q.length}</span></div>
        <div class="bar green"><i style="width:${Math.round(qDone / q.length * 100)}%"></i></div>
        <div class="small muted">${nextQ ? esc(nextQ.text.split('.')[0]) + ' · +' + coins(nextQ.r) : L('Все задания выполнены', 'All quests done')}</div></a>
    </div>
    ${writeTile()}${drBlocks() ? '' : fzTile()}
    ${mangaOn() ? mangaTile() : ''}
  </div>`;
};
function mangaTile() {
  if (!MANGA) { loadManga().then(() => { if (route().name === 'home') render(); }).catch(() => {}); }
  const next = MANGA ? (MANGA.series || []).map(mangaNext).filter(Boolean)[0] : null;
  const opened = mangaOpened();
  return `<a class="tile light row" href="#/manga" style="gap:14px;flex-direction:row;align-items:center"><span style="font-size:28px">📖</span>
    <div class="grow"><div class="t">Манга</div><div class="small muted">${drBlocks() ? '🔒 сначала работа над ошибками · ' : ''}${opened ? 'Открыто томов: ' + opened + ' · ' : ''}${next ? 'следующий том за ' + coins(mangaPrice()) : MANGA ? 'всё открыто' : 'награда за монеты'}</div></div><span class="pill">›</span></a>`;
}

// ----------------------------------------------------------- library ---

/** Her library: no filters while it is small; later a few themes, only ones that really narrow the list. */
function enFilters() {
  const NAMES = { Love: 'Love', 'Later life': 'Later life', Gossip: 'Gossip', Sea: 'By the sea', Letters: 'Letters', Wedding: 'Weddings', Music: 'Music', Food: 'Food', Secret: 'Secrets', Friendship: 'Friends', Christmas: 'Christmas' };
  const unread = Object.keys(BOOKS).filter(id => !isDone(id)).map(id => BOOKS[id]);
  UI.len = 'all'; // her stories are all short: no length filter
  if (unread.length < 8) { UI.genre = 'all'; return []; }
  const n = t => unread.filter(b => has(b.themes, t)).length;
  const themes = Object.keys(NAMES).filter(t => n(t) >= 2 && n(t) < unread.length).sort((a, b) => n(b) - n(a)).slice(0, 5);
  if (UI.genre !== 'all' && themes.indexOf(UI.genre) < 0) UI.genre = 'all';
  return [['all', 'All']].concat(themes.map(t => [t, NAMES[t]]));
}
VIEWS.library = () => {
  const GENRES = EN() ? enFilters() : [['all', 'Все'], ['Сказка', 'Сказки'], ['Рассказ', 'Рассказы'], ['Повесть', 'Повести'], ['Роман', 'Романы'], ['Приключения', 'Приключения'], ['Детектив', 'Детективы'], ['Фантастика', 'Фантастика'], ['Юмор', 'Смешное'], ['Война', 'Про войну'], ['Про животных', 'Про животных'], ['Стихи', 'Стихи'], ['Нон-фикшн', 'Нон-фикшн']];
  const LENS = EN() ? [['all', 'Any length'], ['short', 'Short'], ['mid', 'Medium'], ['long', 'Long']] : [['all', 'Любой длины'], ['short', 'Короткие'], ['mid', 'Средние'], ['long', 'Длинные']];
  const lenOf = b => (EN() ? (b.words < 1500 ? 'short' : b.words < 6000 ? 'mid' : 'long') : b.words < 8000 ? 'short' : b.words < 25000 ? 'mid' : 'long');
  const match = b => (UI.genre === 'all' || b.genre === UI.genre || has(b.themes, UI.genre)) && (UI.len === 'all' || lenOf(b) === UI.len);
  const ids = LIB_ORDER.concat(Object.keys(BOOKS).filter(id => LIB_ORDER.indexOf(id) < 0)).filter(id => BOOKS[id] && match(BOOKS[id]) && !isDone(id));
  const hearts = shortlist();
  const card = id => {
    const b = BOOKS[id], cur = id === S().cur_book, on = hearts.indexOf(id) > -1;
    return `<div class="libcard ${cur ? 'cur' : ''} ${tooHard(b) ? 'later' : ''}">
      <a href="#/book/${id}">${coverHtml(b, '84px', 122, 12)}</a>
      <a class="main" href="#/book/${id}">
        <b style="font-size:16px;line-height:1.25">${esc(b.short)}</b>
        <span class="small muted">${esc(authorOf(b).short)} · ${EN() ? esc(b.level || '') : b.year}</span>
        <span class="tiny muted">${(EN() ? (b.themes || []).slice(0, 3) : [b.genre].concat(b.themes || [])).map(esc).join(' · ')}</span>
        <span class="row wrap" style="gap:6px;margin-top:2px">${levelChip(b)}<span class="tiny" style="color:var(--ink2)">${pagesText(b)} · ${readHours(b).replace('≈ ', '')}</span>${b.ready ? '' : '<span class="soon">' + L('скоро', 'soon') + '</span>'}</span>
      </a>
      ${cur ? '<span class="heart" style="display:flex;align-items:center;justify-content:center">📖</span>'
        : tooHard(b) ? '' : `<button class="heart ${on ? 'on' : ''}" data-act="heart" data-id="${id}" aria-label="${L('Хочу прочитать', 'Want to read')}">${on ? '♥' : '♡'}</button>`}
    </div>`;
  };
  const groups = (EN() ? [['Warm-up', 'A2', id => BOOKS[id].level === 'A2', 'var(--muted)'], ['Step up', 'A2+', id => BOOKS[id].level === 'A2+', 'var(--muted)'],
    ['Your level', 'B1 and up', id => ['A2', 'A2+'].indexOf(BOOKS[id].level) < 0, 'var(--amber-ink)']] : [
    ['Твой уровень', 'читаются легко', id => ageDiff(BOOKS[id]) <= 0, 'var(--muted)'],
    ['Вызов', 'больше монет', id => ageDiff(BOOKS[id]) > 0 && !tooHard(BOOKS[id]), 'var(--amber-ink)'],
    ['Позже', 'откроются с уровнем', id => tooHard(BOOKS[id]), 'var(--faint)'],
  ]).map(([t, note, f, c]) => {
    const list = ids.filter(f);
    return list.length ? `<section class="stack" style="margin-top:6px"><div class="row" style="align-items:baseline"><h2 style="margin:0">${t}</h2><span class="small" style="color:${c}">${note}</span></div>
      <div class="grid2">${list.map(card).join('')}</div></section>` : '';
  }).join('');
  return `<div class="page">
    <header class="head"><h1>${L('Библиотека', 'Library')}</h1>${info('mult')}</header>
    ${GENRES.length > 1 ? `<div class="row wrap" style="gap:8px">${GENRES.map(([k, l]) => `<button class="chip ${UI.genre === k ? 'on' : ''}" data-act="genre" data-k="${k}">${l}</button>`).join('')}</div>` : ''}
    ${EN() ? '' : `<div class="row wrap" style="gap:8px">${LENS.map(([k, l]) => `<button class="chip ${UI.len === k ? 'on' : ''}" data-act="len" data-k="${k}">${l}</button>`).join('')}</div>`}
    ${groups || '<div class="empty">' + L('Таких книг пока нет', 'No stories like this yet') + '</div>'}
  </div>`;
};

// --------------------------------------------------------- book page ---

VIEWS.book = r => {
  const id = r.a, b = BOOKS[id];
  if (!b) return VIEWS.home();
  const s = S(), A = authorOf(b);
  const isCur = id === s.cur_book, done = isDone(id), hard = tooHard(b);
  const hearted = shortlist().indexOf(id) > -1, isNext = s.next_book === id;
  const p = progressOf(id);
  const canStartNow = !s.cur_book || !yes(s.locked);
  let action = '';
  if (isCur && b.ready) {
    const passed = passedCh(id);
    action = passed >= (b.chapters || 1) ? `<a class="btn" href="#/check/${id}/final" style="align-self:flex-start;margin-top:10px">${L('Финальная проверка', 'Final check')}</a>`
      : `<a class="btn" href="#/read/${id}/${passed + 1}" style="align-self:flex-start;margin-top:10px">${passed ? L('Читать главу ', 'Read chapter ') + (passed + 1) : L('Читать', 'Read')}</a>`;
  } else if (!isCur && !done && !hard) {
    action = canStartNow
      ? `<button class="btn" data-act="startBook" data-id="${id}" style="align-self:flex-start;margin-top:10px" ${b.ready ? '' : 'disabled'}>${b.ready ? L('Начать сейчас', 'Start now') : L('Скоро', 'Soon')}</button>`
      : b.ready ? `<button class="btn ${isNext ? 'ghost' : ''}" data-act="pickNext" data-id="${id}" style="align-self:flex-start;margin-top:10px">${isNext ? L('✓ Следующая', '✓ Next') : L('Читать следующей', 'Read next')}</button>`
      : '<button class="btn" disabled style="align-self:flex-start;margin-top:10px">' + L('Скоро', 'Soon') + '</button>';
  } else if (hard) {
    action = '<div class="fact" style="margin-top:8px">Откроется, когда твой уровень дойдёт до ' + (b.age - 2) + ' лет</div>';
  }
  if (!isCur && b.ready) action += `<a class="btn ghost" href="#/read/${id}/1?look=1" style="align-self:flex-start;margin-top:10px">${L('Полистать', 'Look inside')}</a>`;
  // His current book: leaf back through the chapters he has already passed (e.g. to reread the last one).
  else if (isCur && b.ready && Math.min(passedCh(id), b.chapters || 1) > 0) action += `<a class="btn ghost" href="#/read/${id}/${Math.min(passedCh(id), b.chapters || 1)}?look=1" style="align-self:flex-start;margin-top:10px">${L('Полистать', 'Look inside')}</a>`;
  const ills = (b.ills || []).map(n => asset(n, 'class="ill" data-act="zoom"')).join('');
  let review = '';
  if (done) {
    if (p && num(p.stars, 0)) {
      review = `<section class="stack" style="padding-top:18px;border-top:1px solid var(--line)"><h2>${L('Твой отзыв', 'Your review')}</h2><div class="small muted">${esc(readWhen(p))}</div>
        <div class="stars">${'★★★★★'.slice(0, num(p.stars, 0))}${'☆☆☆☆☆'.slice(0, 5 - num(p.stars, 0))}</div>
        ${p.review ? '<div class="review">«' + esc(p.review) + '»</div>' : ''}</section>`;
    } else {
      const st = UI.draftStars || 0;
      review = `<section class="stack" id="review" style="padding-top:18px;border-top:1px solid var(--line)"><h2>${L('Оцени книгу', 'Rate this story')}</h2><div class="small muted">${esc(readWhen(p))}</div>
        <div class="row" style="gap:10px">${[1, 2, 3, 4, 5].map(n => `<button class="starbtn ${n <= st ? 'on' : ''}" data-act="star" data-n="${n}" aria-label="${n}${L(' из 5', ' of 5')}">★</button>`).join('')}</div>
        <textarea class="field" id="reviewText" rows="3" placeholder="${L('Что понравилось, что нет? Можно по-английски.', 'What did you like, and what not? You can write in Russian too.')}"></textarea>
        <button class="btn" data-act="saveReview" data-id="${id}" style="align-self:flex-start" ${st ? '' : 'disabled'}>${L('Сохранить', 'Save')}</button></section>`;
    }
  }
  const askBox = aiOn() ? `<section class="card stack" style="background:#EEF2FD;border:0">
      <div class="row"><h2 style="margin:0">${L('Спросить о книге', 'Ask about this story')}</h2>${info('ai')}${aiLeftHtml('color:var(--muted)')}</div>
      ${chatThread('book', id)}
      <div class="row"><input class="field grow" id="askBook" placeholder="${L('Например: это страшная книга?', 'For example: Is it a sad story?')}" maxlength="300"><button class="btn small" data-act="askBook" data-id="${id}">${L('Спросить', 'Ask')}</button></div></section>` : '';
  const back = r.q.get('from') || (isCur ? 'home' : 'library');
  return `<div class="page white full">
    <header class="head">${backBtn(back)}<div class="grow"></div>
      ${!isCur && !done && !hard ? `<button class="pill" data-act="heart" data-id="${id}" style="${hearted ? 'background:var(--red-soft);border-color:#F4B7B2;color:#B2352F' : ''}">${hearted ? L('♥ В списке', '♥ On my list') : L('♡ Хочу прочитать', '♡ Want to read')}</button>` : ''}
    </header>
    <div class="bookhead">
      ${coverHtml(b, '230px', 330, 24)}
      <div class="grow stack" style="gap:10px">
        <div style="font-size:32px;font-weight:700;line-height:1.15">${esc(b.title)}</div>
        <button class="authorbtn" data-act="author" data-id="${b.author}">
          ${A.portrait ? asset(A.portrait, 'class="avatar"') : `<span class="avatar">${esc((A.name || '?')[0])}</span>`}${esc(A.name)} ›</button>
        <div class="small muted">${EN() ? esc(b.level || '') + ' · ' + (EN_LEVEL[b.level] || '') : b.year + ' · ' + esc(b.genre)}</div>
        <div class="row wrap" style="gap:8px">${(b.themes || []).map(t => '<span class="tag">' + esc(t) + '</span>').join('')}</div>
        <div class="grid3" style="margin-top:6px">
          <div class="fact"><b>${pagesText(b)}</b><span class="tiny muted">${b.counted ? '' : '≈ '}${fmt(b.words)}${L(' слов', ' words')}${b.chapters > 1 ? ' · ' + b.chapters + ' ' + plural(b.chapters, 'глава', 'главы', 'глав', 'chapter', 'chapters') : ''} · ${readHours(b).replace('≈ ', '')}</span></div>
          ${EN() ? '<div class="fact"><b>' + esc(b.level || '') + '</b><span class="tiny muted">' + (EN_LEVEL[b.level] || '') + '</span></div>' : `<div class="fact"><b>${b.age}+ лет</b><span class="tiny muted">${hard ? 'пока сложновато' : ageDiff(b) > 0 ? 'выше твоего уровня · ×' + ru(mult(b)) : ageDiff(b) < 0 ? 'ниже твоего уровня · ×' + ru(mult(b)) : 'твой уровень'}</span></div>`}
          <div class="fact"><b>${hard ? '—' : '≈ ' + coins(bookMins(b) + finalMins(b))}</b><span class="tiny muted">${hard ? '' : (EN() ? bookMins(b) + ' for reading + ' + finalMins(b) + ' for finishing' : bookMins(b) + ' за главы + ' + finalMins(b) + ' за всю книгу')}</span></div>
        </div>
        ${action}
      </div>
    </div>
    <section class="stack" style="gap:8px"><h2>${L('О чём', 'What it is about')}</h2><p style="margin:0;font-size:18px;line-height:1.6;color:var(--ink2)">${esc(b.synopsis || b.oneLiner || '')}</p></section>
    ${b.why ? `<section class="stack" style="gap:8px"><h2>${L('Почему её читают', 'Why people read it')}</h2>${b.why.map(w => `<div class="row" style="align-items:flex-start;gap:10px;font-size:16px;line-height:1.5;color:var(--ink2)"><b style="color:var(--blue)">•</b><span>${esc(w)}</span></div>`).join('')}</section>` : ''}
    ${ills ? `<section class="stack"><h2>${L('Иллюстрации', 'Pictures')}</h2><div class="row wrap">${ills}</div></section>` : ''}
    ${askBox}
    ${review}
  </div>`;
};

// ------------------------------------------------------------ reader ---

VIEWS.read = async r => {
  // Russian books wait for the day's work on mistakes, like the manga.
  if (drBlocks()) return drLockPage('Чтение');
  const id = r.a, n = Math.max(1, parseInt(r.b, 10) || 1);
  const b = BOOKS[id];
  let book;
  try { book = await loadBook(id); } catch (e) { toast(e.message, true); location.hash = '#/book/' + id; return null; }
  const ch = book.chapters[n - 1];
  if (!ch) { location.hash = '#/home'; return null; }
  const pos = store.get('pos_' + id, null);
  const prefs = store.get('rprefs', { size: 2, font: 'golos', spacing: 'normal', theme: 'light' });
  const keepPage = UI.r && UI.r.id === id && UI.r.n === n ? UI.r.page : null;
  // ?look=1: just leafing through a book that is not his current one, or the chapters of his current one
  // he has already passed. Nothing counts: no page times, no words added to his list, no checks,
  // no secret words, and his place in it is not kept.
  const look = r.q.get('look') === '1' && (id !== S().cur_book || n <= passedCh(id));
  UI.r = { id, n, look, page: keepPage != null ? keepPage : (!look && pos && pos.n === n ? -1 : 0), frac: !look && pos && pos.n === n ? pos.frac : 0, pages: 1, prefs, shown: Date.now(), aa: false, pop: null };
  if (!UI.chat || UI.chat.key !== 'reader:' + id + ':' + n) UI.chat = { key: 'reader:' + id + ':' + n, msgs: [], busy: false };
  const passed = passedCh(id) >= n;
  const secret = look ? null : SECRETS[id + ':' + n];
  // Words he knows from other books stay tappable but lose the underline (the secret word keeps it).
  const known = knownBases();
  const own = new Set((D.words || []).filter(w => w.book_id === id).map(w => w.word_id));
  const hwCls = wid => { const g = book.glossary[wid]; return g && g.soft ? 'hw kn' : g && !g.g && !own.has(wid) && known.has(baseKey(g.base)) && !(secret && secret.id === wid) ? 'hw kn' : 'hw'; };
  const html = ch.blocks.map(bl => {
    if (typeof bl === 'object' && bl.img) return `<figure>${asset(bl.img, 'style="width:' + (bl.w || 360) + 'px" data-act="zoom"')}</figure>`;
    // A block with line breaks is a stanza of verse: keep its lines.
    return (bl.indexOf('\n') > -1 ? '<p class="verse">' : '<p>') + esc(bl).replace(/\{(\w+)\|([^}]+)\}/g, (m, wid, text) => `<span class="${hwCls(wid)}" role="button" data-act="word" data-id="${wid}">${text}</span>`).replace(/\n/g, '<br>') + '</p>';
  }).join('');
  const end = look ? `<div class="end">${n < book.chapters.length ? `<a class="btn ghost" href="#/read/${id}/${n + 1}${lookOk(id, n + 1) ? '?look=1' : ''}">${L('Глава ', 'Chapter ')}${n + 1} ›</a>` : ''}<a class="btn ghost" href="#/book/${id}">${L('К книге', 'About the story')}</a></div>`
    // Her stories are one chapter: its questions finish the story and pay for all of it.
    : enShort(b) ? (passed ? `<div class="end"><a class="btn" href="#/home">To my shelf</a></div>` : `<div class="end"><a class="btn" href="#/check/${id}/${n}">Questions about the story · +${coins(chMins(b, ch.words) + finalMins(b))}</a></div>`)
    : n < book.chapters.length || !passed
    ? (passed ? `<div class="end"><a class="btn" href="#/read/${id}/${n + 1}">${L('Глава ', 'Chapter ')}${n + 1} ›</a></div>`
      : `<div class="end"><a class="btn" href="#/check/${id}/${n}">${L('Проверка главы', 'Questions on the chapter')} · +${coins(chMins(b, ch.words))}</a></div>`)
    : `<div class="end"><a class="btn" href="#/check/${id}/final">${L('Финальная проверка', 'Final check')} · +${coins(finalMins(b))}</a></div>`;
  return `<div class="reader ${prefs.theme}" id="reader"${EN() ? ' lang="en"' : ''}>
    <header class="r-bar">
      <a class="r-icon" href="${look ? '#/book/' + id : '#/home'}" aria-label="${L(look ? 'К книге' : 'На полку', 'Back')}">${ICON.back}</a>
      <div class="title">${enShort(b) ? esc(b.short) : esc(b.short) + L(' · Глава ', ' · Chapter ') + n}${look ? L(' · просто листаю', ' · just looking') : ''}${secret && !secretFound(id, n) ? ' · 🔎' : ''}</div>
      ${look ? `<button class="r-icon" data-act="toc" aria-label="${L('Главы и страницы', 'Chapters and pages')}" style="width:auto;padding:0 10px;font-size:15px;font-weight:600">${L('Главы', 'Chapters')}</button>` : ''}
      ${aiOn() ? `<button class="r-icon" data-act="chat" aria-label="${L('Обсудить', 'Talk about it')}">${ICON.chat}</button>` : ''}
      ${ttsOk() ? `<button class="r-icon" id="ttsBtn" data-act="tts" aria-label="Read aloud">${ICON.speak}</button>` : ''}
      <button class="r-icon" data-act="aa" aria-label="${L('Текст', 'Text')}">Aa</button>
    </header>
    <div class="r-body" id="rbody">
      <div class="r-viewport" id="rvp"><div class="r-cols" id="rcols">
        <div class="chno">${enShort(b) ? 'by ' + esc(authorOf(b).name) : L('Глава ', 'Chapter ') + n}</div>${ch.title ? '<h1>' + esc(ch.title) + '</h1>' : ''}${html}${end}
      </div></div>
      <button class="r-tap l" data-act="pg" data-d="-1" aria-label="${L('Назад', 'Back')}"></button>
      <button class="r-tap r" data-act="pg" data-d="1" aria-label="${L('Дальше', 'Next')}"></button>
    </div>
    <footer class="r-foot">
      <button class="pgbtn" id="pgPrev" data-act="pg" data-d="-1" aria-label="${L('Предыдущая страница', 'Previous page')}">${ICON.back}</button>
      <div class="r-prog"><div class="bar"><i id="pgBar" style="width:0"></i></div><span id="pgText"></span></div>
      <button class="pgbtn" id="pgNext" data-act="pg" data-d="1" aria-label="${L('Следующая страница', 'Next page')}">${ICON.next}</button>
    </footer>
    <button id="askSel" class="btn small" data-act="askSel" hidden style="position:absolute;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom) + 96px);z-index:5"></button>
    <div id="rpanel"></div>
  </div>`;
};

/** Lays the chapter out in columns, one column per page, and shows the current page. */
function layoutReader(first) {
  const R = UI.r, cols = $('#rcols'), vp = $('#rvp'), body = $('#rbody');
  if (!R || !cols || !vp) return;
  const sizes = [17, 18, 20, 22, 24, 26];
  const FONTS = { golos: "'Golos Text', system-ui, sans-serif", ptserif: "'PT Serif', Georgia, serif", literata: 'Literata, Georgia, serif' };
  const lh = { tight: 1.45, normal: 1.6, wide: 1.8 }[R.prefs.spacing] || 1.6;
  const bw = body.clientWidth, bh = body.clientHeight;
  const W = Math.min(660, bw - 2 * Math.max(56, Math.round(bw * 0.08)));
  const G = 120;
  vp.style.width = W + 'px';
  vp.style.marginLeft = -(W / 2) + 'px';
  cols.style.width = W + 'px';
  cols.style.columnWidth = W + 'px';
  cols.style.columnGap = G + 'px';
  cols.style.fontFamily = FONTS[R.prefs.font] || FONTS.golos;
  cols.style.fontSize = sizes[R.prefs.size] + 'px';
  cols.style.setProperty('--lh', lh);
  const side = Math.max(40, (bw - W) / 2 - 8);
  document.querySelectorAll('.r-tap').forEach(t => { t.style.width = side + 'px'; });
  vp.style.height = (bh - 26) + 'px';
  const measure = () => {
    if (!UI.r || UI.r !== R) return;
    const frac = R.pages > 1 && R.page >= 0 ? R.page / R.pages : null;
    cols.style.transition = 'none';
    R.pages = Math.max(1, Math.round((cols.scrollWidth + G) / (W + G)));
    if (R.page < 0) R.page = Math.min(R.pages - 1, Math.round(R.frac * R.pages));
    else if (frac != null && !first) R.page = Math.min(R.pages - 1, Math.round(frac * R.pages));
    R.page = Math.min(R.page, R.pages - 1);
    R.W = W; R.G = G;
    showPage();
    requestAnimationFrame(() => { cols.style.transition = ''; });
  };
  measure();
  if (first) {
    // Pictures arrive after the text; each one that loads can change the page count.
    cols.querySelectorAll('img').forEach(img => img.addEventListener('load', measure));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
    attachSwipe(body);
  }
}

function showPage() {
  const R = UI.r, cols = $('#rcols');
  if (!R || !cols) return;
  cols.style.transform = 'translateX(' + -(R.page * (R.W + R.G)) + 'px)';
  $('#pgText').textContent = L('Страница ', 'Page ') + (R.page + 1) + L(' из ', ' of ') + R.pages;
  $('#pgBar').style.width = Math.round((R.page + 1) / R.pages * 100) + '%';
  $('#pgPrev').disabled = R.page === 0;
  $('#pgNext').disabled = R.page >= R.pages - 1;
  if (!R.look) store.set('pos_' + R.id, { n: R.n, frac: R.pages > 1 ? R.page / R.pages : 0 });
}

function turnPage(d) {
  const R = UI.r;
  if (!R) return;
  const page = Math.max(0, Math.min(R.pages - 1, R.page + d));
  if (page === R.page) return;
  if (d > 0 && !R.look) recordPage(R);
  if (TTS.on && !TTS.auto) ttsStop();
  R.page = page;
  R.shown = Date.now();
  closePanel();
  hideAskSel();
  showPage();
}

/** Text on the page he is looking at (sent with AI questions as context). */
function visibleText() {
  const vp = $('#rvp');
  if (!vp) return '';
  const box = vp.getBoundingClientRect();
  return [...document.querySelectorAll('#rcols p')].filter(p => { const r = p.getBoundingClientRect(); return r.right > box.left + 4 && r.left < box.right - 4; })
    .map(p => p.textContent).join('\n').slice(0, 3000);
}

/* Seconds per page feed the reading-speed estimate (used for book lengths and minutes, never shown).
   Words per page are estimated from the chapter length. */
function recordPage(R) {
  const book = bookNow(R.id);
  if (!book) return;
  const secs = Math.round((Date.now() - R.shown) / 1000);
  const words = Math.round(book.chapters[R.n - 1].words / R.pages);
  const buf = store.get('pagebuf', []);
  buf.push({ book_id: R.id, chapter: R.n, page: R.page + 1, words, secs });
  store.set('pagebuf', buf);
  bump('pages');
  if (secs >= 5 && secs <= 180) bump('secs', secs);
  bumpHour();
  if (buf.length >= 10) flushPages();
}
async function flushPages() {
  const buf = store.get('pagebuf', []);
  if (!buf.length || flushPages.on) return;
  flushPages.on = true;
  try {
    const res = await api('pages', { rows: buf });
    store.set('pagebuf', store.get('pagebuf', []).slice(buf.length));
    if (res && res.wpm) { D.settings.wpm = res.wpm; saveCache(); }
  } catch (e) { /* try later */ } finally { flushPages.on = false; }
}
function leaveReader() { if (UI.r) { flushPages(); UI.r = null; hideAskSel(); } }

function attachSwipe(el) {
  let x0 = null, y0 = null;
  el.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  el.addEventListener('touchend', e => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    const sel = window.getSelection && String(window.getSelection());
    if (!sel && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) turnPage(dx < 0 ? 1 : -1);
    x0 = null;
  }, { passive: true });
}
window.addEventListener('resize', () => { if (UI.r) { UI.r.frac = UI.r.page / UI.r.pages; UI.r.page = -1; layoutReader(false); } });
document.addEventListener('keydown', e => {
  if (!UI.r || /input|textarea/i.test(e.target.tagName)) return;
  if (e.key === 'ArrowRight' || e.key === ' ') turnPage(1);
  if (e.key === 'ArrowLeft') turnPage(-1);
});

/* Selecting any text (long press on the iPad) offers "Спросить про «…»". */
document.addEventListener('selectionchange', () => {
  const btn = $('#askSel');
  if (!btn || !UI.r || !aiOn()) return;
  const sel = window.getSelection();
  const text = sel ? String(sel).trim().replace(/\s+/g, ' ') : '';
  const inside = sel && sel.rangeCount && $('#rcols') && $('#rcols').contains(sel.anchorNode);
  if (inside && text.length >= 2 && text.length <= 200) {
    btn.textContent = L('Спросить про «', 'What does “') + (text.length > 30 ? text.slice(0, 28) + '…' : text) + L('»', '” mean?');
    btn.dataset.text = text;
    const para = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement).closest('p');
    btn.dataset.ctx = sentenceAround(para ? para.textContent : '', text);
    btn.hidden = false;
  } else if (!text) hideAskSel();
});
/** The sentence of a paragraph that contains the phrase (or the start of the paragraph). */
function sentenceAround(para, phrase) {
  const parts = String(para || '').match(/[^.!?…]+[.!?…]*/g) || [];
  const hit = parts.find(x => x.indexOf(phrase) > -1);
  return String(hit || para || phrase).trim().slice(0, 500);
}
function hideAskSel() { const b = $('#askSel'); if (b) b.hidden = true; }

/** May he leaf through this chapter? Any chapter of other books; of his current book only those he has passed. */
const lookOk = (id, n) => id !== S().cur_book || n <= passedCh(id);
/** Leafing through: every chapter, and a slider to jump to any page of this one. */
function tocPanel() {
  const R = UI.r, book = bookNow(R.id);
  if (!book) return '';
  return `<div class="r-panel r-aa" style="max-height:70vh;overflow:auto">
    <div class="small muted">${L('Страница ', 'Page ')}<b id="tocPg">${R.page + 1}</b>${L(' из ', ' of ')}${R.pages}</div>
    <input type="range" id="tocRange" min="1" max="${R.pages}" value="${R.page + 1}" style="width:100%">
    <div class="stack" style="gap:2px">${book.chapters.map((c, i) => { const open = lookOk(R.id, i + 1), next = !open && i === passedCh(R.id);
      const inner = `<span class="muted" style="width:24px">${i + 1}</span><span class="grow">${esc(c.title || 'Глава ' + (i + 1))}</span><span class="tiny muted">${pagesText(c)}</span>`;
      const st = `gap:10px;padding:9px 4px;border-radius:8px;${i + 1 === R.n ? 'background:var(--soft);font-weight:700' : ''}`;
      return open || next ? `<a href="#/read/${R.id}/${i + 1}${open ? '?look=1' : ''}" class="row" style="${st}">${inner}</a>` : `<div class="row" style="${st};opacity:.4">${inner}</div>`; }).join('')}</div>
  </div>`;
}
function closePanel() { const p = $('#rpanel'); if (p) p.innerHTML = ''; if (UI.r) { UI.r.aa = false; UI.r.toc = false; UI.r.pop = null; UI.r.chat = false; } }

function aaPanel() {
  const P = UI.r.prefs;
  const seg = (key, val, label, style) => `<button class="seg ${P[key] === val ? 'on' : ''}" data-act="pref" data-k="${key}" data-v="${val}" style="${style || ''}">${label}</button>`;
  return `<div class="r-panel r-aa">
    <div class="row"><button class="seg" style="flex:0 0 56px" data-act="fontsize" data-d="-1" aria-label="${L('Мельче', 'Smaller')}">A</button>
      <div class="grow" style="text-align:center">${[17, 18, 20, 22, 24, 26][P.size]}</div>
      <button class="seg" style="flex:0 0 56px;font-size:22px" data-act="fontsize" data-d="1" aria-label="${L('Крупнее', 'Bigger')}">A</button></div>
    <div class="row" style="gap:8px">${seg('font', 'golos', 'Golos', "font-family:'Golos Text'")}${seg('font', 'ptserif', 'PT Serif', "font-family:'PT Serif'")}${seg('font', 'literata', 'Literata', 'font-family:Literata')}</div>
    <div class="row" style="gap:8px">${seg('spacing', 'tight', L('Плотнее', 'Tighter'))}${seg('spacing', 'normal', L('Обычно', 'Normal'))}${seg('spacing', 'wide', L('Шире', 'Wider'))}</div>
    <div class="row" style="gap:8px">${seg('theme', 'light', L('Светлый', 'Light'))}${seg('theme', 'sepia', L('Сепия', 'Sepia'))}${seg('theme', 'dark', L('Тёмный', 'Dark'))}</div>
    ${ttsOk() ? `<div class="row" style="gap:8px"><span class="small muted" style="flex:0 0 auto">Voice</span>${[[0.7, 'Slow'], [0.85, 'Steady'], [1, 'Normal']].map(([v, l]) => `<button class="seg ${ttsRate() === v ? 'on' : ''}" data-act="ttsRate" data-v="${v}">${l}</button>`).join('')}</div>` : ''}
    <button data-act="bug" style="align-self:flex-start;padding:6px 0;color:var(--blue);font-size:15px;font-weight:600">${L('Сообщить об ошибке', 'Report a problem')}</button>
  </div>`;
}

/** Tapping a word shows its explanation and quietly puts it on his list. Nothing changes on the page. */
function tapWord(wid) {
  const R = UI.r, book = bookNow(R.id);
  const g = book && book.glossary[wid];
  if (!g) return;
  if (!R.look && !g.g && !wordFor(R.id, wid, g)) save([{ t: 'Words', rows: [newWord(R.id, wid, g.base, 'tap')] }]);
  const secret = R.look ? null : SECRETS[R.id + ':' + R.n];
  if (secret && secret.id === wid && !secretFound(R.id, R.n)) {
    const found = store.get('secrets', {});
    found[R.id + ':' + R.n] = today();
    store.set('secrets', found);
    setTimeout(() => toast('🔎 Тайное слово найдено! Забери награду в «Заданиях».'), 400);
  }
  R.pop = wid;
  $('#rpanel').innerHTML = `<div class="r-panel r-pop">
    <div class="row" style="align-items:flex-start;justify-content:space-between">
      <div><div class="base">${esc(g.base)}${ttsOk() ? ` <button class="r-icon say" data-act="sayWord" data-t="${esc(g.base)}" aria-label="Say the word">${ICON.speak}</button>` : ''}</div><div class="gram">${esc(g.gram || '')}</div></div>
      <button class="r-icon" data-act="closePanel" aria-label="${L('Закрыть', 'Close')}">${ICON.close}</button></div>
    <div class="ru" lang="ru">${esc(g.ru)}</div>
    ${aiOn() ? `<button data-act="askWord" data-base="${esc(g.base)}" style="align-self:flex-start;padding:8px 0;color:var(--blue);font-size:15px;font-weight:600">${L('Всё равно непонятно — спросить', 'Explain in simple English')}</button>` : ''}</div>`;
}
// ------------------------------------------------------- read aloud ---
/* Her app only: the phone's own voice reads the page aloud in British English (speechSynthesis, free,
   on the device), one sentence at a time with the sentence highlighted, and goes on to the next page by
   itself. A 🔊 in the word card says the word. Turning a page by hand or leaving the reader stops it. */
const TTS = { on: false, list: [], i: 0, done: new Set(), auto: false };
function ttsOk() { return EN() && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function'; }
function ttsVoice() {
  const vs = speechSynthesis.getVoices().filter(v => /^en[-_]/i.test(v.lang));
  const gb = vs.filter(v => /GB/i.test(v.lang));
  return gb.find(v => /google/i.test(v.name)) || gb[0] || vs.find(v => /google/i.test(v.name)) || vs[0] || null;
}
if ('speechSynthesis' in window) { try { speechSynthesis.getVoices(); speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices(); } catch (e) { /* no voices */ } }
function ttsRate() { return num(store.get('tts_rate', 0.85), 0.85); }
function ttsUtter(text) {
  const u = new SpeechSynthesisUtterance(text);
  const v = ttsVoice();
  if (v) u.voice = v;
  u.lang = v ? v.lang : 'en-GB';
  u.rate = ttsRate();
  return u;
}
function sayWord(text) {
  if (!ttsOk()) return;
  speechSynthesis.cancel();
  ttsStop();
  speechSynthesis.speak(ttsUtter(text));
}
/** The sentences that start on the page now showing, as ranges over the text. */
function ttsSentences() {
  const vp = $('#rvp'), cols = $('#rcols');
  if (!vp || !cols) return [];
  // Page of a point = its distance from the start of the columns (the same while the page slides).
  const R = UI.r, x0 = cols.getBoundingClientRect().left, stride = (R.W || 1) + (R.G || 0), out = [];
  const pageOf = x => Math.floor((x - x0 + 2) / stride);
  cols.querySelectorAll('h1, p').forEach((el, bi) => {
    const r0 = el.getBoundingClientRect();
    if (pageOf(r0.right - 4) < R.page || pageOf(r0.left) > R.page) return;
    const nodes = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let t, full = '';
    while ((t = walk.nextNode())) { nodes.push([t, full.length]); full += t.nodeValue; }
    const at = k => { for (let j = nodes.length - 1; j >= 0; j--) if (nodes[j][1] <= k) return [nodes[j][0], k - nodes[j][1]]; return [nodes[0][0], 0]; };
    const re = /[^.!?…]+(?:[.!?…]+["”’)]*|$)\s*/g;
    let m;
    while ((m = re.exec(full)) && m[0]) {
      const text = m[0].trim();
      if (!/\w/.test(text)) continue;
      const a = m.index + (m[0].length - m[0].trimStart().length), b = a + text.length;
      const range = document.createRange();
      const [na, oa] = at(a), [nb, ob] = at(b);
      range.setStart(na, oa); range.setEnd(nb, Math.min(ob, nb.nodeValue.length));
      const rect = range.getClientRects()[0];
      if (!rect || pageOf(rect.left) !== R.page) continue;
      out.push({ key: UI.r.id + ':' + UI.r.n + ':' + bi + ':' + a, text, range });
    }
  });
  return out.filter(s => !TTS.done.has(s.key));
}
function ttsMark(range) {
  try { if (window.CSS && CSS.highlights) { if (range) CSS.highlights.set('tts', new Highlight(range)); else CSS.highlights.delete('tts'); } } catch (e) { /* old browser: no highlight */ }
}
function ttsButton() { const b = $('#ttsBtn'); if (b) { b.innerHTML = TTS.on ? ICON.stop : ICON.speak; b.classList.toggle('on', TTS.on); b.setAttribute('aria-label', TTS.on ? 'Stop reading' : 'Read aloud'); } }
function ttsStart() {
  if (!ttsOk() || !UI.r) return;
  speechSynthesis.cancel();
  TTS.on = true; TTS.done = new Set();
  closePanel();
  ttsPage();
}
function ttsPage() {
  TTS.list = ttsSentences(); TTS.i = 0;
  ttsButton();
  ttsNext();
}
function ttsNext() {
  if (!TTS.on || !UI.r || !$('#rcols')) return ttsStop();
  if (TTS.i >= TTS.list.length) {
    // End of the page: on to the next one, or stop at the end of the chapter.
    if (UI.r.page >= UI.r.pages - 1) return ttsStop();
    TTS.auto = true; turnPage(1); TTS.auto = false;
    setTimeout(() => { if (TTS.on) ttsPage(); }, 450);
    return;
  }
  const s = TTS.list[TTS.i];
  TTS.done.add(s.key);
  ttsMark(s.range);
  const u = ttsUtter(s.text);
  u.onend = () => { if (TTS.on) { TTS.i++; ttsNext(); } };
  u.onerror = e => { if (TTS.on && e.error !== 'interrupted' && e.error !== 'canceled') { TTS.i++; ttsNext(); } };
  speechSynthesis.speak(u);
}
function ttsStop() {
  const was = TTS.on;
  TTS.on = false;
  ttsMark(null);
  if (was && 'speechSynthesis' in window) speechSynthesis.cancel();
  ttsButton();
}
function secretFound(id, n) { return !!store.get('secrets', {})[id + ':' + n]; }

// --------------------------------------------------------------- AI ---

const AI_ERRORS_EN = {
  AI_OFF: 'Questions are turned off at the moment.',
  AI_LIMIT: 'No more questions today. You can ask again tomorrow!',
  AI_QUOTA: 'Too many questions at once. Please try again in a minute.',
  AI_DAY: 'The free answers have run out for today. You can ask again tomorrow.',
  AI_NOKEY: 'Questions are not set up yet.',
  AI_BUSY: 'The AI is busy. Please try again in a few minutes. This question was not counted.',
  AI_FAIL: 'Something went wrong, no answer. Please try again a bit later. This question was not counted.',
  TIMEOUT: 'The AI is taking too long. Please try again in a minute. This question was not counted.',
};
function aiErrors() { return EN() ? AI_ERRORS_EN : AI_ERRORS; }
const AI_ERRORS = {
  AI_OFF: 'Вопросы сейчас выключены.',
  AI_LIMIT: 'На сегодня вопросы закончились. Завтра будут новые!',
  AI_QUOTA: 'Слишком много вопросов сразу. Попробуй через минуту.',
  AI_DAY: 'На сегодня бесплатные ответы ИИ закончились. Завтра можно спрашивать снова.',
  AI_NOKEY: 'Вопросы ещё не настроены.',
  AI_BUSY: 'ИИ сейчас перегружен. Попробуй через несколько минут — вопрос не потратился.',
  AI_FAIL: 'Что-то пошло не так, ответа нет. Попробуй ещё раз чуть позже — вопрос не потратился.',
  TIMEOUT: 'ИИ слишком долго думает. Попробуй ещё раз через минуту — вопрос не потратился.',
};
function chatThread(kind, id) {
  const C = UI.chat && UI.chat.key === kind + ':' + id ? UI.chat : null;
  if (!C || !C.msgs.length) return '';
  return '<div class="stack" style="gap:10px">' + C.msgs.map(m => `<div class="stack" style="gap:6px">
    <div style="align-self:flex-end;max-width:80%;padding:10px 14px;border-radius:14px 14px 4px 14px;background:var(--blue);color:#FFFFFF">${esc(m.q)}</div>
    <div style="max-width:90%;padding:12px 14px;border-radius:14px 14px 14px 4px;background:#FFFFFF;line-height:1.55;white-space:pre-wrap">${m.err ? '<span class="ai-err">' + esc(m.err) + '</span>' : m.a ? esc(m.a) : '<span class="muted">' + L('Думаю', 'Thinking') + '</span><span class="typing" aria-hidden="true"><i></i><i></i><i></i></span>'}</div></div>`).join('') + '</div>';
}
function chatPanel() {
  const C = UI.chat;
  const starters = C.msgs.length ? '' : `<div class="row wrap" style="gap:8px">${(EN() ? ['Let’s talk about the story. Ask me a question.', 'Explain this page in simple words', 'Check my English: '] : ['Объясни, что здесь происходит', 'Почему герой так поступил?', 'Что значит последняя фраза на странице?'])
    .map(q => `<button class="chip" data-act="askStarter" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>`;
  return `<div class="r-panel r-pop" style="max-height:70vh;overflow-y:auto">
    <div class="row"><b style="font-size:20px">${L('Обсудить', 'Talk about it')}</b>${info('ai')}${aiLeftHtml('color:var(--r-muted)')}
      <button class="r-icon" data-act="closePanel" aria-label="${L('Закрыть', 'Close')}">${ICON.close}</button></div>
    ${chatThread('reader', UI.r.id + ':' + UI.r.n)}${starters}
    <div class="row"><input class="field grow" id="askInput" placeholder="${L('Свой вопрос…', 'Write here…')}" maxlength="300" value="${esc(C.draft || '')}"><button class="btn small" data-act="askSend">${L('Спросить', 'Send')}</button></div></div>`;
}
function openChat(prefill, send) {
  if (!UI.r) return;
  closePanel();
  UI.r.chat = true;
  UI.chat.draft = prefill || '';
  $('#rpanel').innerHTML = chatPanel();
  if (send && prefill) askAI(prefill);
  else { const i = $('#askInput'); if (i) i.focus(); }
}
async function askAI(q, kind, bookId) {
  q = String(q || '').trim();
  if (!q) return;
  const C = UI.chat;
  if (C.busy) return;
  if (aiLeft() <= 0) return toast(aiErrors().AI_LIMIT, true);
  const isBook = kind === 'book';
  const msg = { q, a: '' };
  const history = C.msgs.filter(m => m.a && !m.err).map(m => ({ q: m.q, a: m.a }));
  // A question about one word or phrase sends only its sentence (see askWord / askSel).
  const focus = C.focus && q.indexOf(C.focus.phrase) > -1 ? C.focus : null; C.focus = null;
  C.msgs.push(msg); C.busy = true; C.draft = '';
  const redraw = () => { if (isBook) render(); else if (UI.r && UI.r.chat) $('#rpanel').innerHTML = chatPanel(); };
  redraw();
  try {
    const res = await api('ask', isBook ? { kind: 'book', book_id: bookId, question: q, history }
      : focus ? { kind: 'word', book_id: UI.r.id, chapter: UI.r.n, phrase: focus.phrase, sentence: focus.sentence, question: q, history: [] }
      : { kind: 'reader', book_id: UI.r.id, chapter: UI.r.n, page: visibleText(), question: q, history }, 45000);
    msg.a = res.answer;
    D.settings.ai_used_date = today();
    D.settings.ai_used = num(D.settings.ai_used_date === today() ? D.settings.ai_used : 0, 0) + 1;
    D.ai_count = num(D.ai_count, 0) + 1;
    saveCache();
    bump('asks');
  } catch (e) {
    const code = String(e.message).split(' ')[0];
    msg.err = aiErrors()[code] || (/fetch|network|load/i.test(e.message) ? L('Нет связи. Спроси, когда будет интернет.', 'No connection. Please ask when you are online.') : L('Не получилось ответить. Попробуй ещё раз.', 'Could not answer. Please try again.'));
  }
  C.busy = false;
  redraw();
}

// ------------------------------------------------------- chapter check ---

VIEWS.check = async r => {
  const id = r.a, isFinal = r.b === 'final', n = isFinal ? 0 : parseInt(r.b, 10);
  let book;
  try { book = await loadBook(id); } catch (e) { toast(e.message, true); location.hash = '#/home'; return null; }
  const key = id + ':' + r.b;
  if (!UI.check[key]) {
    let qs;
    if (isFinal) qs = book.final.map((q, i) => Object.assign({ text: q.q }, shuffle(q.o, 'f' + i + q.q)));
    else {
      const ch = book.chapters[n - 1];
      // Story questions grow with the chapter (about one per 450 words, 4 to 8), drawn from a bigger pool;
      // every new try draws a different set, so retrying is not guessing.
      const t = tries(key);
      const nq = Math.min(ch.quiz.length, Math.max(4, Math.min(8, Math.round(ch.words / 450))));
      const pick = seeded(ch.quiz.map((q, i) => i), key + ':' + t).slice(0, nq).sort((a, b) => a - b);
      qs = pick.map(i => Object.assign({ text: ch.quiz[i].q }, shuffle(ch.quiz[i].o, 'q' + n + i + t + ch.quiz[i].q)));
      // Two word questions: words he tapped first, then words not yet on his list.
      const qwIds = seeded(Object.keys(ch.qword || {}), key + ':w' + t);
      const rank = w => { const row = wordFor(id, w, book.glossary[w]); return row && row.src === 'tap' && row.st === 'learning' ? 0 : !row ? 1 : 2; };
      qwIds.sort((a, b) => rank(a) - rank(b)).slice(0, 2)
        .forEach(qw => qs.push(Object.assign({ text: ch.qword[qw].q, qword: qw }, shuffle(ch.qword[qw].o, 'w' + qw + t))));
    }
    UI.check[key] = { qs, answers: {}, done: false, score: 0, passed: false };
  }
  const C = UI.check[key];
  const need = passMark(C.qs.length, isFinal);
  const qHtml = C.qs.map((q, i) => `<section class="q">
    <div class="qt"><span>${i + 1}</span><span>${esc(q.text)}</span></div>
    <div class="grid2" style="gap:10px">${q.opts.map((o, j) => {
      let cls = 'opt';
      if (C.done && C.passed && j === q.a) cls += ' right';
      else if (C.done && C.passed && C.answers[i] === j) cls += ' wrong';
      else if (C.answers[i] === j) cls += ' sel';
      else if (C.done) cls += ' dim';
      return `<button class="${cls}" data-act="answer" data-key="${key}" data-i="${i}" data-j="${j}" ${C.done ? 'disabled' : ''}>${esc(o)}</button>`;
    }).join('')}</div></section>`).join('');
  const all = C.qs.every((q, i) => C.answers[i] !== undefined);
  let foot;
  if (!C.done) foot = `<button class="btn" data-act="submitCheck" data-key="${key}" style="align-self:flex-start" ${all ? '' : 'disabled'}>${L('Проверить', 'Check my answers')}</button>`;
  else if (C.passed) foot = `<section class="result"><div class="grow stack" style="gap:4px"><b style="font-size:20px">${C.score}${L(' из ', ' of ')}${C.qs.length} · ${enShort(BOOKS[id]) ? 'story finished!' : isFinal ? L('книга прочитана!', 'book finished!') : L('глава засчитана', 'chapter done')}</b>
      <span style="color:var(--dark-muted)">${C.mins ? '+' + coins(C.mins) : L('Эта глава уже была засчитана', 'This story was already counted')}${C.note ? ' · ' + esc(C.note) : ''}</span></div>
      <a class="btn amber" href="${isFinal || enShort(BOOKS[id]) ? '#/book/' + id + '?from=home' : n < book.chapters.length ? '#/read/' + id + '/' + (n + 1) : '#/home'}">${isFinal || enShort(BOOKS[id]) ? L('Оценить книгу', 'Rate the story') : n < book.chapters.length ? L('Глава ', 'Chapter ') + (n + 1) + ' ›' : L('На полку', 'To my shelf')}</a></section>`;
  else foot = `<section class="result fail"><b class="grow" style="font-size:20px">${C.score}${L(' из ', ' of ')}${C.qs.length} · ${L('нужно ', 'needed: ')}${need}</b>
      ${isFinal ? '' : `<a class="btn ghost" href="#/read/${id}/${n}">${L('Перечитать', 'Read again')}</a>`}<button class="btn" data-act="retryCheck" data-key="${key}">${L('Ещё раз', 'Try again')}</button></section>`;
  return `<div class="page white full"${EN() ? ' lang="en"' : ''}>
    <header class="head">${backBtn(isFinal ? 'home' : 'read/' + id + '/' + n)}<h1>${enShort(BOOKS[id]) ? esc(BOOKS[id].short) : isFinal ? L('Финальная проверка', 'Final check') : L('Проверка · глава ', 'Questions · chapter ') + n}</h1>${info(enShort(BOOKS[id]) ? 'en_quiz' : isFinal ? 'final' : 'quiz')}</header>
    ${qHtml}${foot}</div>`;
};

function submitCheck(key) {
  const [id, which] = key.split(':');
  const isFinal = which === 'final', n = isFinal ? 0 : parseInt(which, 10);
  const C = UI.check[key], b = BOOKS[id], book = bookNow(id);
  C.score = C.qs.filter((q, i) => C.answers[i] === q.a).length;
  C.passed = C.score >= passMark(C.qs.length, isFinal);
  C.done = true;
  const ops = [], set = {};
  const words = [];
  let mins = 0;
  if (!isFinal) {
    const ch = book.chapters[n - 1];
    // Hard words of a finished chapter join his list even if he did not tap them.
    hardIds(ch).forEach(w => {
      const g = book.glossary[w];
      if (g && !g.g && !g.soft && !wordFor(id, w, g) && !words.some(x => baseKey(x.base) === baseKey(g.base))) words.push(newWord(id, w, g.base, 'book'));
    });
    C.qs.forEach((q, qi) => {
      if (!q.qword) return;
      const w = q.qword;
      const row = words.find(x => x.word_id === w) || wordFor(id, w, book.glossary[w]) || newWord(id, w, book.glossary[w].base, 'book');
      const merged = Object.assign({}, row, C.answers[qi] === C.qs[qi].a ? rightAnswer(row) : wrongAnswer(row));
      const k = words.findIndex(x => x.key === merged.key);
      if (k > -1) words[k] = merged; else words.push(merged);
    });
    const already = passedCh(id) >= n;
    if (enShort(b) && C.passed && !already) {
      // Her stories are one chapter each: passing the questions finishes the story, paying for the chapter
      // and for the whole book at once, with the bingo stamp and the move to the next story (as his final check).
      const p = progressOf(id), cell = bingoCellFor(b, p), s = S();
      mins = chMins(b, ch.words) + finalMins(b);
      C.rankBefore = rankIdx(words90());
      ops.push(ledger('chapter', chMins(b, ch.words), id + ':' + n), ledger('final', finalMins(b), id));
      ops.push({ t: 'Progress', rows: [Object.assign({ book_id: id, started: today() }, p || {}, { status: 'done', chapters_passed: n, finished: today(), final_score: C.score, bingo: cell || '', updated: today() })] });
      const next = s.next_book && BOOKS[s.next_book] && BOOKS[s.next_book].ready && !isDone(s.next_book) ? s.next_book : '';
      set.cur_book = next;
      if (next) { set.next_book = ''; set.locked = true; }
      set.shortlist = shortlist().filter(x => x !== id && x !== next).join(',');
      if (cell) C.note = 'bingo: “' + cell.split(':').slice(1).join(':') + '”';
      C.enDone = true;
    } else if (C.passed && !already) {
      mins = chMins(b, ch.words);
      C.rankBefore = rankIdx(words90());
      ops.push(ledger('chapter', mins, id + ':' + n));
      ops.push({ t: 'Progress', rows: [Object.assign({ book_id: id, status: 'reading', started: today() }, progressOf(id) || {}, { chapters_passed: n, updated: today() })] });
    }
    ops.push({ t: 'Checks', rows: [{ id: rid(), date: today(), book_id: id, chapter: n, score: C.score, total: C.qs.length, passed: C.passed && !already, mins, words: C.passed && !already ? ch.words : 0 }] });
  } else {
    const p = progressOf(id);
    if (C.passed && !(p && p.status === 'done')) {
      mins = finalMins(b);
      ops.push(ledger('final', mins, id));
      const cell = bingoCellFor(b, p);
      ops.push({ t: 'Progress', rows: [Object.assign({ book_id: id, started: today() }, p || {}, { status: 'done', finished: today(), final_score: C.score, bingo: cell || '', updated: today() })] });
      const s = S();
      const next = s.next_book && BOOKS[s.next_book] && BOOKS[s.next_book].ready && !isDone(s.next_book) ? s.next_book : '';
      set.cur_book = next;
      if (next) { set.next_book = ''; set.locked = true; }
      set.shortlist = shortlist().filter(x => x !== id && x !== next).join(',');
      if (cell) C.note = L('бинго: «', 'bingo: “') + cell.split(':').slice(1).join(':') + L('»', '”');
    }
    ops.push({ t: 'Checks', rows: [{ id: rid(), date: today(), book_id: id, chapter: 'final', score: C.score, total: C.qs.length, passed: C.passed, mins, words: 0 }] });
  }
  if (words.length) ops.push({ t: 'Words', rows: words });
  C.mins = mins;
  save(ops, Object.keys(set).length ? set : null);
  if ((isFinal || C.enDone) && C.passed) bingoRewards();
  if (C.rankBefore != null && rankIdx(words90()) > C.rankBefore) setTimeout(() => toast(L('Новое звание: ', 'New title: ') + RANKS[rankIdx(words90())].name + '!'), 600);
  render();
}

// ------------------------------------------------------------- Блиц ---

function dueWords() {
  const t = today();
  return (D.words || []).filter(w => (w.st === 'learning' || w.st === 'archived') && (!w.due || w.due <= t));
}
function dueCases() {
  return CASES.filter(c => { const w = wordRow('case:' + c.id); return !w || ((w.st === 'learning' || w.st === 'archived') && (!w.due || w.due <= today())); });
}
function dueCount() { return dueWords().filter(w => w.book_id !== 'case').length; }

/* A round is always about BZ_SIZE questions in BZ_SECS seconds. Words due today come first (these move
   on in his schedule); the rest is practice with his other words, which only counts if he gets it wrong. */
const BZ_SIZE = 20, BZ_SECS = 120;
async function buildRound() {
  const due = dueWords().filter(w => w.book_id !== 'case');
  const dueKeys = new Set(due.map(w => w.key));
  const t = today();
  const extra = (D.words || []).filter(w => w.book_id !== 'case' && !dueKeys.has(w.key) && ['learning', 'archived', 'learned'].indexOf(w.st) > -1)
    .sort((a, b) => (a.st === 'learning' ? 0 : 1) - (b.st === 'learning' ? 0 : 1) || String(a.due || t).localeCompare(String(b.due || t)));
  const books = {};
  for (const bid of new Set(due.concat(extra).map(w => w.book_id))) { try { books[bid] = await loadBook(bid); } catch (e) { /* skip */ } }
  const has = w => books[w.book_id] && books[w.book_id].glossary[w.word_id] && !books[w.book_id].glossary[w.word_id].g;
  const rank = w => (num(w.misses, 0) > 0 ? 0 : w.src === 'tap' ? 1 : 2);
  const words = due.filter(has).sort((a, b) => rank(a) - rank(b)).slice(0, 30);
  const practice = seeded(extra.filter(has), 'bz' + t + num((stats()[t] || {}).bzRounds, 0)).slice(0, Math.max(0, BZ_SIZE - words.length));
  const pool = Object.keys(books).reduce((a, bid) => a.concat(Object.values(books[bid].glossary).filter(g => !g.g).map(g => g.base)), []);
  // Each word is asked in its current form (meaning → in a sentence → word from meaning). No case questions.
  return words.map(w => wordQ(w, books[w.book_id].glossary[w.word_id], pool))
    .concat(practice.map(w => Object.assign(wordQ(w, books[w.book_id].glossary[w.word_id], pool), { practice: true })));
}
/** s = 0: meaning, 1: in a sentence, 2 (or the month check): the word from its meaning. */
function wordQ(w, g, pool, forceMeaning) {
  const s = forceMeaning ? 0 : w.st === 'archived' ? 2 : num(w.s, 0);
  const base = { key: w.key, kind: 'word', label: g.base, old: num(w.s, 0) >= 1 || w.st === 'archived' };
  if (s === 1) return Object.assign(base, { tag: 'В предложении', prompt: g.c.p, sub: 'Какое слово подходит?' }, shuffle(g.c.o, w.key + 'c'));
  if (s >= 2) {
    const others = pool.filter(x => x !== g.base);
    const pick = [0, 7, 13].map(k => others[(w.key.length * 5 + k) % Math.max(1, others.length)] || '—');
    return Object.assign(base, { tag: 'Слово по значению', prompt: g.m.o[0], sub: 'Какое это слово?' }, shuffle([g.base].concat(pick), w.key + 'r'));
  }
  return Object.assign(base, { tag: 'Значение', prompt: g.base, sub: 'Что это значит?' }, shuffle(g.m.o, w.key + 'm' + (forceMeaning ? '2' : '')));
}
const BZ_EN = { 'Значение': 'Meaning', 'Что это значит?': 'What does it mean?', 'В предложении': 'In a sentence', 'Какое слово подходит?': 'Which word fits?', 'Слово по значению': 'Word from its meaning', 'Какое это слово?': 'Which word is it?' };
function caseQ(c) { return Object.assign({ key: 'case:' + c.id, kind: 'case', label: c.p.replace('…', c.o[0]), tag: 'Падежи', prompt: c.p, sub: c.sub }, shuffle(c.o, c.id)); }

VIEWS.blitz = async () => {
  const B = UI.bz;
  const s = S();
  const head = `<header class="head"><a class="icon-btn" href="#/home" aria-label="${L('Назад', 'Back')}" style="background:transparent;border-color:#2B3344;color:#FFFFFF">${ICON.back}</a>
    <h1 class="row" style="gap:8px">${ICON.bolt}${L('Блиц', 'Blitz')}</h1>${info(EN() ? 'en_blitz' : 'blitz')}<span class="small" style="color:var(--dark-muted)">${L('Рекорд', 'Best')} ${num(s.best_blitz, 0)}</span></header>`;
  if (!B || B.phase === 'intro') {
    const round = await buildRound();
    UI.bz = { phase: 'intro', round };
    if (EN()) return `<div class="page dark full" lang="en">${head}
      <section class="stack" style="margin-top:80px;align-items:center;text-align:center;gap:18px">
        <div style="font-size:96px;font-weight:700;line-height:1">${round.length || '—'}</div>
        <div style="font-size:20px;color:var(--dark-muted)">${round.length ? round.length + (round.length === 1 ? ' question' : ' questions') + (round.filter(q => !q.practice).length ? ' · ' + round.filter(q => !q.practice).length + ' for today, the rest is practice' : ' · practice') : 'Words for Blitz come from your stories. Read a story and answer its questions, and they will appear.'}</div>
        ${round.length ? '<button class="btn amber" data-act="bzStart" style="margin-top:20px;padding:18px 64px;font-size:20px">Start · ' + (BZ_SECS / 60) + ' min</button>' : ''}
      </section></div>`;
    return `<div class="page dark full">${head}
      <section class="stack" style="margin-top:80px;align-items:center;text-align:center;gap:18px">
        <div style="font-size:96px;font-weight:700;line-height:1">${round.length || '—'}</div>
        <div style="font-size:20px;color:var(--dark-muted)">${round.length ? plural(round.length, 'вопрос', 'вопроса', 'вопросов') + (round.filter(q => !q.practice).length ? ' · ' + round.filter(q => !q.practice).length + ' на сегодня, остальные — повторение' : ' · повторение') : 'Слова для Блица берутся из книг. Прочитай первую главу — и они появятся.'}</div>
        ${round.length ? '<button class="btn amber" data-act="bzStart" style="margin-top:20px;padding:18px 64px;font-size:20px">Старт · ' + (BZ_SECS / 60) + ' мин</button>' : ''}
      </section></div>`;
  }
  if (B.phase === 'run') {
    const q = B.round[B.qi] || B.round[B.round.length - 1];
    return `<div class="page dark full"${EN() ? ' lang="en"' : ''}>${head}
      <div class="row" style="gap:18px"><b id="bzT" style="font-size:32px;width:56px;font-variant-numeric:tabular-nums">${B.t}</b>
        <div class="bar amber grow" style="height:10px;background:var(--dark-line)"><i id="bzBar" style="width:${Math.round(B.t / BZ_SECS * 100)}%;transition:width 1s linear"></i></div>
        <b style="font-size:20px"><span style="color:#8FE3B5">✓</span> ${B.score}</b></div>
      <section class="stack" style="min-height:240px;padding-top:20px;gap:12px">
        <span class="bz-tag ${q.kind === 'case' ? 'case' : ''}">${EN() ? BZ_EN[q.tag] || q.tag : q.tag}</span>
        <div style="font-size:34px;font-weight:700;line-height:1.3">${esc(q.prompt)}</div>
        <div style="font-size:19px;color:var(--dark-muted)">${esc(EN() ? BZ_EN[q.sub] || q.sub : q.sub)}</div></section>
      <div class="grid2" style="gap:12px">${q.opts.map((o, j) => `<button class="bz-opt" data-act="bzPick" data-j="${j}">${esc(o)}</button>`).join('')}</div>
      <div style="min-height:28px;font-size:18px;font-weight:600;color:${B.fbOk ? '#8FE3B5' : '#FF9C97'}">${esc(B.fb || '')}</div></div>`;
  }
  const won = B.qi >= BZ_MIN;
  return `<div class="page dark full"${EN() ? ' lang="en"' : ''}>${head}
    <section class="stack" style="margin-top:30px;gap:10px">
      <div style="font-size:64px;font-weight:700;line-height:1">${B.score} ${L('верно', 'right')}</div>
      <div style="font-size:20px;color:var(--amber);font-weight:600">${won ? '+' + coins(bzMins(B.score, B.qi)) : ''}</div>
      <div class="stack" style="margin-top:20px;gap:6px">${B.log.map(l => `<div class="row" style="gap:16px;padding:12px 16px;border-radius:12px;background:var(--dark2)">
        <div class="grow" style="font-size:18px">${esc(l.label)}</div>
        <div class="dots">${[0, 1, 2].map(i => '<i class="' + (i < l.s ? 'on' : '') + '"></i>').join('')}</div>
        <div style="width:170px;text-align:right;font-size:14px;color:var(--dark-muted)">${l.practice ? L('повторение', 'practice') : l.s >= 3 ? (l.learned ? L('выучено!', 'learned!') : L('отдыхает месяц', 'rests for a month')) : l.ok ? L('дальше — в другой день', 'next step another day') : L('заново', 'starts again')}</div></div>`).join('')}</div>
      <div class="row" style="margin-top:22px"><a class="btn ghost" href="#/home" style="color:#FFFFFF;border-color:#5B6475">${L('На полку', 'Home')}</a><button class="btn amber" data-act="bzAgain">${L('Ещё раунд', 'Another round')}</button></div>
    </section></div>`;
};

function bzStart() {
  const B = UI.bz;
  if (!B || !B.round.length) return;
  Object.assign(B, { phase: 'run', t: BZ_SECS, qi: 0, score: 0, log: [], changed: {}, fb: '', old: 0, cases: 0 });
  bump('bzRounds');
  clearInterval(bzStart.timer);
  bzStart.timer = setInterval(() => {
    if (!UI.bz || UI.bz.phase !== 'run' || route().name !== 'blitz') { clearInterval(bzStart.timer); return; }
    UI.bz.t--;
    if (UI.bz.t <= 0) bzEnd();
    else { const t = $('#bzT'), bar = $('#bzBar'); if (t) t.textContent = UI.bz.t; if (bar) bar.style.width = Math.round(UI.bz.t / BZ_SECS * 100) + '%'; }
  }, 1000);
  render();
}

function bzPick(j) {
  const B = UI.bz, q = B.round[B.qi];
  if (!q) return;
  const ok = j === q.a;
  const isCase = q.kind === 'case';
  const row = B.changed[q.key] || wordRow(q.key) || (isCase ? { key: q.key, book_id: 'case', word_id: q.key.slice(5), base: q.label, st: 'learning', s: 0, due: today(), misses: 0, src: 'case', added: today(), last: '' } : null);
  if (row && q.practice && ok) {
    // Practice (not due today): a right answer doesn't move the word on.
    B.log = B.log.filter(l => l.key !== q.key).concat([{ key: q.key, label: q.label, s: row.st === 'learned' || row.st === 'archived' ? 3 : num(row.s, 0), ok, practice: true }]);
  } else if (row) {
    const wasArchived = row.st === 'archived';
    const merged = Object.assign({}, row, ok ? rightAnswer(row) : wrongAnswer(row));
    B.changed[q.key] = merged;
    B.log = B.log.filter(l => l.key !== q.key).concat([{ key: q.key, label: q.label, s: merged.st === 'learned' ? 3 : num(merged.s, 0), ok, learned: wasArchived && ok }]);
  }
  if (ok && q.old) B.old++;
  if (ok && isCase) B.cases++;
  if (!ok) {
    // A missed word comes back later in the same round, from its meaning.
    let again = null;
    if (isCase) again = caseQ(CASES.find(c => 'case:' + c.id === q.key));
    else { const book = bookNow(row.book_id); if (book) again = wordQ(row, book.glossary[row.word_id], [], true); }
    if (again) B.round.splice(Math.min(B.round.length, B.qi + 4), 0, again);
  }
  B.qi++;
  B.score += ok ? 1 : 0;
  B.fb = ok ? L('Верно', 'Right') : L('Правильно: ', 'Right answer: ') + q.opts[q.a];
  B.fbOk = ok;
  if (B.qi >= B.round.length) bzEnd(); else render();
}

/* Блиц pays for trying: a round with at least BZ_MIN answers (right or wrong) pays the set minutes, and
   one with BZ_GREAT right answers pays twice that (parent's choice). A round left to run out pays nothing. */
const BZ_MIN = 10, BZ_GREAT = 20;
/** Days with a Blitz round that counts (BZ_MIN+ answers), the run of such days up to today (or up to
 *  yesterday while today's round is still to come), and the weekly bonus: 3, 5 and 7 days of the week. */
function bzDays() { return new Set((D.checks || []).filter(c => c.book_id === 'blitz' && yes(c.passed)).map(c => c.date)); }
function bzStreak() {
  const days = bzDays(), d = parseIso(today());
  if (!days.has(iso(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(iso(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function bzWeekTiers() { const v = num(S().blitz_week, 10); return [[3, Math.max(1, Math.round(v * 0.3))], [5, Math.max(1, Math.round(v * 0.5))], [7, v]]; }
function bzMins(score, answered) { const r = num(S().blitz_reward, 1); return answered < BZ_MIN ? 0 : score >= BZ_GREAT ? 2 * r : r; }
function bzHomeLine() {
  const n = bzStreak(), done = bzDays().has(today());
  const wk = weekStart(today()), week = [...bzDays()].filter(x => x >= wk).length;
  const next = bzWeekTiers().find(([k]) => week < k);
  const streak = n ? '🔥 ' + n + ' ' + plural(n, 'день', 'дня', 'дней', 'day', 'days') + L(' подряд', ' in a row') : '';
  const todo = done ? '' : L('Сегодня ещё не было', 'Not played today yet');
  const bonus = next ? L('неделя ' + week + '/' + next[0] + ' · +' + next[1], 'week ' + week + '/' + next[0] + ' · +' + next[1]) : L('неделя 7/7 ✓', 'week 7/7 ✓');
  return `<div class="small" style="color:${done ? 'var(--dark-muted)' : 'var(--amber)'};margin-top:4px">${[streak, todo, bonus].filter(Boolean).join(' · ')}</div>`;
}
function bzEnd() {
  clearInterval(bzStart.timer);
  const B = UI.bz;
  if (!B || B.phase !== 'run') return;
  B.phase = 'done';
  const s = S();
  const ops = [];
  const rows = Object.values(B.changed);
  if (rows.length) ops.push({ t: 'Words', rows });
  ops.push({ t: 'Checks', rows: [{ id: rid(), date: today(), book_id: 'blitz', chapter: 'blitz', score: B.score, total: B.qi, passed: B.qi >= BZ_MIN, mins: bzMins(B.score, B.qi), words: 0 }] });
  if (bzMins(B.score, B.qi)) ops.push(ledger('blitz', bzMins(B.score, B.qi)));
  bump('bzOld', B.old); bump('cases', B.cases);
  const set = {};
  if (B.score > num(s.best_blitz, 0)) set.best_blitz = B.score;
  save(ops, Object.keys(set).length ? set : null);
  render();
}

// ----------------------------------------------------------- quests ---

function claimed(ref) { return (D.ledger || []).some(l => l.kind === 'quest' && l.ref === ref); }
function questCtx() {
  const t = today(), wk = weekStart(t), st = stats(), d = st[t] || {};
  const checks = D.checks || [];
  const chOf = c => c.book_id !== 'blitz' && c.chapter !== 'final' && yes(c.passed);
  const bz = checks.filter(c => c.book_id === 'blitz');
  const weekDates = Object.keys(st).filter(x => x >= wk);
  return {
    ai: aiOn(),
    unreviewed: doneRows().some(p => !num(p.stars, 0)),
    day: {
      checks: checks.filter(c => c.date === t && chOf(c)).length,
      pages: d.pages || 0, secs: d.secs || 0, hearts: d.hearts || 0, asks: d.asks || 0, bzOld: d.bzOld || 0, cases: d.cases || 0,
      bzBest: bz.filter(c => c.date === t).reduce((a, c) => Math.max(a, num(c.score, 0)), 0),
      morning: Object.keys(d.hours || {}).some(h => Number(h) < 9) ? 1 : 0,
    },
    week: {
      days: weekDates.filter(x => readDay(st[x])).length,
      checks: checks.filter(c => c.date >= wk && chOf(c)).length,
      bzDays: new Set(bz.filter(c => c.date >= wk && yes(c.passed)).map(c => c.date)).size,
      bzRight: bz.filter(c => c.date >= wk).reduce((a, c) => a + num(c.score, 0), 0),
      reviews: doneRows().filter(p => p.review && p.updated >= wk).length,
    },
  };
}
function questList() {
  const s = S(), t = today(), wk = weekStart(t), c = questCtx();
  const mk = (g, q, period) => ({ g, id: q.id, icon: q.icon, text: q.text, n: q.n, r: q.r, p: Math.min(q.p(c), q.n), ref: q.id + ':' + period });
  const daily = seeded(DAILY_QUESTS.filter(q => !q.when || q.when(c)), 'd' + t).slice(0, 3).map(q => mk('day', q, t));
  const list = daily.slice();
  list.push({ g: 'combo', id: 'combo', icon: '🔥', text: L('Комбо: все три задания дня', 'Combo: all three quests of the day'), p: daily.filter(q => q.p >= q.n).length, n: 3, r: 3, ref: 'combo:' + t });
  // Secret words: ones found but not yet claimed stay listed, plus the one in the chapter he is on now.
  const cur = BOOKS[s.cur_book];
  const found = store.get('secrets', {});
  const keys = Object.keys(found).filter(k => SECRETS[k] && !claimed('secret:' + k));
  if (cur && cur.ready) {
    const k = s.cur_book + ':' + Math.min(passedCh(s.cur_book) + 1, cur.chapters || 1);
    if (SECRETS[k] && keys.indexOf(k) < 0 && !claimed('secret:' + k)) keys.push(k);
  }
  keys.forEach(k => list.push({ g: 'special', id: 'secret', icon: '🔎', text: 'Тайное слово: в главе ' + k.split(':')[1] + ' есть слово, которое значит «' + SECRETS[k].hint + '». Найди и нажми на него.', p: found[k] ? 1 : 0, n: 1, r: 1, ref: 'secret:' + k }));
  const perfect = (D.checks || []).some(x => x.date === t && x.book_id !== 'blitz' && x.chapter !== 'final' && num(x.total, 0) > 0 && num(x.score, 0) === num(x.total, 0));
  list.push({ g: 'special', id: 'perfect', icon: '🎯', text: L('Проверка главы без единой ошибки', 'Story questions with no mistakes'), p: perfect ? 1 : 0, n: 1, r: 2, ref: 'perfect:' + t });
  bzWeekTiers().forEach(([n, r], i) => list.push({ g: 'blitz', id: 'bzweek', icon: '⚡'.repeat(i + 1), text: n === 7 ? L('Блиц все 7 дней недели', 'Blitz on all 7 days of the week') : L('Блиц ' + n + ' ' + plural(n, 'день', 'дня', 'дней') + ' на этой неделе', 'Blitz on ' + n + ' days this week'), p: Math.min(c.week.bzDays, n), n, r, ref: 'bzweek' + n + ':' + wk }));
  if ((D.drills || []).length || fzOn()) { const dw = [...drDays()].filter(x => x >= wk).length; drWeekTiers().forEach(([n, r], i) => list.push({ g: 'drill', id: 'drweek', icon: '🎯'.repeat(i + 1), text: n === 7 ? '«Мои ошибки» все 7 дней недели' : '«Мои ошибки» ' + n + ' ' + plural(n, 'день', 'дня', 'дней') + ' на этой неделе', p: Math.min(dw, n), n, r, ref: 'drweek' + n + ':' + wk })); }
  seeded(WEEKLY_QUESTS.filter(q => !q.when || q.when(c)), 'w' + wk).slice(0, 2).forEach(q => list.push(mk('week', q, wk)));
  if (cur && !isDone(s.cur_book)) {
    const end = new Date(); end.setMonth(end.getMonth() + 1, 0);
    list.push({ g: 'week', id: 'book', icon: '🏁', text: L('Дочитай «' + cur.short + '» до ', 'Finish “' + cur.short + '” by ') + end.toLocaleDateString(L('ru-RU', 'en-GB'), { day: 'numeric', month: 'long' }), p: passedCh(s.cur_book), n: (cur.chapters || 1) + (EN() ? 0 : 1), r: 5, ref: 'book:' + s.cur_book + ':' + t.slice(0, 7) });
  }
  return list;
}

VIEWS.quests = () => {
  const list = questList();
  const done = list.filter(q => q.p >= q.n).length;
  const card = q => {
    const ok = q.p >= q.n, got = claimed(q.ref);
    return `<div class="quest ${ok && !got ? 'ready' : ''} ${got ? 'claimed' : ''}"><div class="ic">${q.icon}</div>
      <div class="grow stack" style="gap:8px"><b style="font-size:17px;font-weight:600;line-height:1.35">${esc(q.text)}</b>
        <div class="row"><div class="bar grow ${ok ? 'green' : ''}"><i style="width:${Math.round(Math.min(1, q.p / q.n) * 100)}%"></i></div><span class="small muted" style="width:52px;text-align:right">${Math.min(q.p, q.n)} / ${q.n}</span></div></div>
      ${ok && !got ? `<button class="btn amber small" data-act="claim" data-ref="${esc(q.ref)}" data-r="${q.r}">${L('Забрать', 'Claim')} +${q.r}</button>` : `<span class="reward ${got ? 'got' : ''}">${got ? '✓ +' + q.r : '+' + q.r + L(' мин', '')}</span>`}</div>`;
  };
  const groups = (EN() ? [['day', 'Today'], ['combo', 'Combo'], ['blitz', 'Blitz week'], ['special', 'Special'], ['week', 'Week and month']] : [['day', 'Сегодня'], ['combo', 'Комбо'], ['blitz', 'Блиц-неделя'], ['drill', 'Мои ошибки — неделя'], ['special', 'Особые'], ['week', 'Неделя и месяц']])
    .map(([g, t]) => { const items = list.filter(q => q.g === g); return items.length ? `<section class="stack"><h2 style="margin:0">${t}</h2>${items.map(card).join('')}</section>` : ''; }).join('');
  return `<div class="page"><header class="head"><h1>${L('Задания', 'Quests')}</h1>${info('quests')}<span class="muted">${done}${L(' из ', ' of ')}${list.length}</span></header>${groups}</div>`;
};

// ------------------------------------------------------- collection ---

function bingoCard(n) {
  if (n <= 1) return BINGO_FIRST.slice();
  // Later cards: squares some unread book in the library can fill (or that depend on how he reads).
  const unread = Object.keys(BOOKS).filter(id => !isDone(id)).map(id => BOOKS[id]);
  const ctxAny = { above: true, above2: true, newAuthor: true, sameAuthor: true, fast: true };
  const usable = Object.keys(BINGO_POOL).filter(k => unread.some(b => BINGO_POOL[k](b, ctxAny)));
  const size = BINGO_COLS * BINGO_ROWS, pick = seeded(usable, 'bingo' + n).slice(0, size);
  // Her small library may not fill a card: top up with squares about how she reads (always possible).
  if (EN() && pick.length < size) seeded(['Read within a week', 'New author for you', 'Same author again', 'Happy ending'], 'pad' + n).forEach(k => { if (pick.length < size && pick.indexOf(k) < 0) pick.push(k); });
  return pick;
}
function bingoState(n) {
  n = n || num(S().bingo_card, 1);
  const labels = bingoCard(n);
  const cells = labels.map(label => ({ label, book: null }));
  doneRows().filter(p => p.bingo && String(p.bingo).split(':')[0] === String(n)).forEach(p => {
    const c = cells.find(x => x.label === String(p.bingo).split(':').slice(1).join(':'));
    if (c && !c.book) c.book = p.book_id;
  });
  const lines = [];
  if (BINGO_COLS === 4 && BINGO_ROWS === 4) {
    for (let i = 0; i < 4; i++) { lines.push([0, 1, 2, 3].map(k => i * 4 + k)); lines.push([0, 1, 2, 3].map(k => k * 4 + i)); }
    lines.push([0, 5, 10, 15], [3, 6, 9, 12]);
  } else for (let i = 0; i < BINGO_ROWS; i++) lines.push(Array.from({ length: BINGO_COLS }, (_, k) => i * BINGO_COLS + k)); // smaller card: rows only
  const full = lines.map((l, i) => ({ i, l })).filter(x => x.l.every(k => cells[k] && cells[k].book));
  return { n, cells, full, complete: cells.length === BINGO_COLS * BINGO_ROWS && cells.every(c => c.book) };
}
function bingoCtx(b, p) {
  const others = doneIds().map(id => BOOKS[id]).filter(x => x && x !== b);
  const started = p && p.started ? p.started : today();
  return {
    above: ageDiff(b) > 0, above2: ageDiff(b) >= 2,
    newAuthor: !others.some(x => x.author === b.author), sameAuthor: others.some(x => x.author === b.author),
    fast: (parseIso(today()) - parseIso(started)) / 864e5 <= 7,
  };
}
function bingoCellFor(b, p) {
  const st = bingoState();
  if (st.complete) return '';
  const ctx = bingoCtx(b, p);
  const free = st.cells.filter(c => !c.book && BINGO_POOL[c.label] && BINGO_POOL[c.label](b, ctx));
  return free.length ? st.n + ':' + free[0].label : '';
}
function bingoRewards() {
  const st = bingoState();
  const ops = st.full.filter(x => !(D.ledger || []).some(l => l.kind === 'bingo' && l.ref === 'c' + st.n + 'l' + x.i)).map(x => ledger('bingo', 10, 'c' + st.n + 'l' + x.i));
  if (st.complete && !(D.ledger || []).some(l => l.kind === 'bingo' && l.ref === 'c' + st.n + 'full')) ops.push(ledger('bingo', 30, 'c' + st.n + 'full'));
  if (ops.length) { save(ops); setTimeout(() => toast(st.complete ? L('Карточка бинго заполнена! +', 'Bingo card complete! +') + coins(ops.length * 10 + 20) : L('Бинго! +', 'Bingo! +') + coins(ops.length * 10)), 900); }
}

function achievements() {
  const done = doneIds().map(id => BOOKS[id]).filter(Boolean);
  const st = stats();
  const cards = num(S().bingo_card, 1);
  let lines = 0, complete = 0;
  for (let n = 1; n <= cards; n++) { const b = bingoState(n); lines += b.full.length; if (b.complete) complete++; }
  const ctx = {
    count: f => done.filter(f).length,
    longest: done.reduce((a, b) => Math.max(a, num(b.words, 0)), 0),
    month: doneRows().filter(p => p.finished >= addDays(today(), -30)).length,
    above: done.filter(b => ageDiff(b) > 0).length,
    authors: new Set(done.map(b => b.author)).size,
    perfect: chapterChecks().filter(c => num(c.total, 0) > 0 && num(c.score, 0) === num(c.total, 0)).length,
    learned: (D.words || []).filter(w => w.book_id !== 'case' && (w.st === 'archived' || w.st === 'learned')).length,
    cases: (D.words || []).filter(w => w.book_id === 'case' && (w.st === 'archived' || w.st === 'learned')).length,
    blitz: num(S().best_blitz, 0),
    secrets: Object.keys(store.get('secrets', {})).length,
    questions: num(D.ai_count, 0),
    reviews: doneRows().filter(p => p.review).length,
    days: Object.keys(st).filter(x => readDay(st[x])).length,
    mornings: Object.keys(st).filter(x => Object.keys(st[x].hours || {}).some(h => Number(h) < 9)).length,
    evenings: Object.keys(st).filter(x => Object.keys(st[x].hours || {}).some(h => Number(h) >= 20)).length,
    lines, cards: complete,
  };
  return ACHIEVEMENTS.map(([icon, name, value, steps, forms]) => {
    const v = value(ctx), t = steps.filter(x => v >= x).length, next = steps[t];
    const unit = n => (EN() ? (n === 1 ? forms[0] : forms[1]) : plural(n, forms[0], forms[1], forms[2]));
    return { icon, name, t, goal: next ? fmt(v) + ' / ' + fmt(next) + ' · ' + unit(next) : fmt(v) + ' ' + unit(v) + L(' · все ступени', ' · all steps done'), pct: next ? Math.min(1, v / next) : 1 };
  });
}

function shelfCard(p, from) {
  const b = BOOKS[p.book_id] || { short: p.book_id, color: '#5B6475' };
  const st = num(p.stars, 0);
  return `<a class="stack" href="#/book/${p.book_id}?from=${from}" style="gap:6px">${coverHtml(b, '100%', 200, 15)}
    <b style="font-size:15px;line-height:1.25">${esc(b.short || p.book_id)}</b>
    ${st ? `<span style="font-size:16px;letter-spacing:2px;color:var(--amber)">${'★★★★★'.slice(0, st)}${'☆☆☆☆☆'.slice(0, 5 - st)}</span>` : '<span class="small" style="color:var(--blue);font-weight:600">' + L('Оцени книгу', 'Rate it') + '</span>'}</a>`;
}
function bingoGrid(st) {
  const inLine = new Set([].concat(...st.full.map(x => x.l)));
  return '<div class="bingo" style="grid-template-columns:repeat(' + BINGO_COLS + ',minmax(0,1fr))">' + st.cells.map((c, i) => {
    if (!c.book) return `<div class="bcell"><div class="lbl">${esc(c.label)}</div></div>`;
    const b = BOOKS[c.book] || { short: c.book, color: '#5B6475' };
    return `<div class="bcell on ${inLine.has(i) ? 'line' : ''}">${b.cover ? asset(b.cover) : `<div class="mini" style="background:${b.color}"></div>`}
      <div class="lbl">${esc(c.label)}</div><div class="stamp"><i>✓</i>${esc(b.short)}</div></div>`;
  }).join('') + '</div>';
}

VIEWS.collection = () => {
  const done = doneRows().sort((a, b) => String(b.finished).localeCompare(String(a.finished)));
  const ach = achievements();
  const st = bingoState();
  const n = st.n;
  return `<div class="page">
    <header class="head"><h1>${L('Коллекция', 'Collection')}</h1></header>
    <section class="stack"><div class="row"><h2 class="grow" style="margin:0">${L('Прочитано', 'Read')} · ${done.length}</h2>${done.length > 4 ? '<a class="pill" href="#/shelf">' + L('Все ›', 'All ›') + '</a>' : ''}</div>
      ${done.length ? `<div class="grid4">${done.slice(0, 4).map(p => shelfCard(p, 'collection')).join('')}</div>` : '<div class="empty">' + L('Здесь появятся книги, которые ты дочитаешь.', 'Stories you finish will appear here.') + '</div>'}</section>
    <section class="card stack"><div class="row"><h2 style="margin:0">${L('Книжное бинго · карточка ', 'Story bingo · card ')}${n}</h2>${info('bingo')}<span class="muted" style="margin-left:auto">${st.cells.filter(c => c.book).length}${L(' из ', ' of ')}${st.cells.length}</span></div>
      ${st.complete ? `<div class="row" style="padding:14px 16px;border-radius:12px;background:var(--green-soft)"><b class="grow">${L('Карточка заполнена! 🎉', 'Card complete! 🎉')}</b><button class="btn small" data-act="newCard">${L('Начать карточку ', 'Start card ')}${n + 1}</button></div>` : ''}
      ${bingoGrid(st)}
      ${n > 1 ? `<div class="row wrap small muted" style="gap:8px">${L('Заполненные: ', 'Completed: ')}${Array.from({ length: n - 1 }, (_, i) => `<a class="pill" href="#/card/${i + 1}">${L('Карточка ', 'Card ')}${i + 1} ✓</a>`).join('')}</div>` : ''}</section>
    <section class="stack"><h2 style="margin:0">${L('Достижения', 'Achievements')} · ${ach.filter(a => a.t).length}${L(' из ', ' of ')}${ach.length}</h2>
      <div class="grid3">${ach.map(a => `<div class="ach"><div class="medal t${a.t}">${a.icon}</div><div class="grow"><b style="font-size:15px">${a.name}</b>
        <div class="tiny muted" style="line-height:1.3">${a.goal}</div><div class="bar ${a.t ? 'green' : ''}" style="height:6px;margin-top:6px"><i style="width:${Math.round(a.pct * 100)}%"></i></div></div></div>`).join('')}</div></section>
  </div>`;
};

VIEWS.card = r => {
  const st = bingoState(num(r.a, 1));
  return `<div class="page full"><header class="head">${backBtn('collection')}<h1>${L('Карточка ', 'Card ')}${st.n}</h1></header>${bingoGrid(st)}</div>`;
};

VIEWS.shelf = () => {
  const sorts = { recent: (a, b) => String(b.finished).localeCompare(String(a.finished)), stars: (a, b) => num(b.stars, 0) - num(a.stars, 0), author: (a, b) => authorOf(BOOKS[a.book_id] || {}).name.localeCompare(authorOf(BOOKS[b.book_id] || {}).name) };
  const done = doneRows().sort(sorts[UI.shelfSort] || sorts.recent);
  const totalWords = done.reduce((a, p) => a + num((BOOKS[p.book_id] || {}).words, 0), 0);
  return `<div class="page full">
    <header class="head">${backBtn('collection')}<h1>${L('Прочитано', 'Read')} · ${done.length}</h1></header>
    <div class="small muted">${fmt(totalWords)}${L(' слов · ', ' words · ')}${new Set(done.map(p => (BOOKS[p.book_id] || {}).author)).size} ${plural(new Set(done.map(p => (BOOKS[p.book_id] || {}).author)).size, 'автор', 'автора', 'авторов', 'author', 'authors')}</div>
    <div class="row wrap" style="gap:8px">${[['recent', L('Недавние', 'Recent')], ['stars', L('Лучшие', 'Best')], ['author', L('По автору', 'By author')]].map(([k, l]) => `<button class="chip ${UI.shelfSort === k ? 'on' : ''}" data-act="shelfSort" data-k="${k}">${l}</button>`).join('')}</div>
    <div class="grid4">${done.map(p => shelfCard(p, 'shelf')).join('')}</div>
  </div>`;
};

// ------------------------------------------------------------ level ---

VIEWS.me = () => {
  const s = S();
  const cal = calibrated();
  const nPassed = chapterChecks().filter(c => yes(c.passed)).length;
  const lm = langMonths(), hm = hisMonths();
  const ageMin = 6, ageMax = 16;
  const pos = m => Math.max(0, Math.min(100, (m / 12 - ageMin) / (ageMax - ageMin) * 100));
  const hero = EN() ? enHero() : cal ? `<section class="darkcard stack" style="gap:12px">
      <div class="row" style="gap:10px"><span class="muted">Читаешь как носитель языка в возрасте</span>${info('level')}</div>
      <div style="font-size:44px;font-weight:700;line-height:1.1">${ym(lm)}</div>
      <div class="bar amber" style="height:8px"><i style="width:${Math.round(levelWait() * 100)}%"></i></div>
      <div class="small muted">Уровень меряет тест словаря раз в три месяца. Чтение и Блиц растят его между тестами — а тест показывает, насколько.</div>
      <div class="scale"><div class="rail"></div><div class="fill" style="width:${pos(lm)}%"></div>
        <div class="you" style="left:${pos(lm)}%"><b>ты</b><i></i></div>
        <div class="age" style="left:${pos(hm)}%"><span>твой возраст</span><i></i></div>
        <div class="ticks">${Array.from({ length: 11 }, (_, i) => '<span>' + (ageMin + i) + '</span>').join('')}</div></div>
      <div class="small muted">Твой возраст — ${ym(hm)} · сравнение с детьми, для которых русский родной</div>
      ${levelDue() ? `<a class="btn amber" href="#/test" style="align-self:flex-start">Проверка уровня · +${coins(LEVEL_REWARD)}</a>`
        : placed() ? `<div class="small muted">Следующая проверка уровня — через ${levelDueIn()} ${plural(levelDueIn(), 'день', 'дня', 'дней')}</div>` : ''}
      ${levelHistory().length > 1 ? `<div class="stack" style="gap:4px;margin-top:4px">${levelHistory().slice().reverse().map(h => `<div class="small muted">${esc(h.d)} · ${ym(h.m)}${h.s ? ' · словарь ≈ ' + fmt(Math.round(h.s / 100) * 100) : ''}</div>`).join('')}</div>` : ''}</section>`
    : `<section class="darkcard stack" style="gap:14px"><span class="muted">Язык</span>
      <div style="font-size:26px;font-weight:700;line-height:1.25">Уровень появится после трёх проверок глав</div>
      <div class="row" style="gap:8px">${[0, 1, 2].map(i => `<i style="width:64px;height:10px;border-radius:5px;background:${i < nPassed ? 'var(--amber)' : 'var(--dark-line)'}"></i>`).join('')}</div>
      <a class="btn ghost" href="#/test" style="align-self:flex-start;color:#FFFFFF;border-color:#5B6475">Или пройди тест · 10 мин</a></section>`;
  // Coverage: how many of the words in each prepared book he probably knows.
  const covBooks = Object.keys(BOOKS).map(id => BOOKS[id]).filter(b => b.bands && coverage(b) != null).sort((a, b) => a.age - b.age);
  const covHtml = covBooks.length ? `<section class="card stack" style="gap:12px"><div class="row"><b>Сколько слов ты знаешь в книгах</b>${info('cover')}</div>
    ${covBooks.slice(0, 8).map(b => { const v = coverage(b); return `<div class="row" style="gap:12px"><span style="width:200px" class="small">${esc(b.short)} <span class="muted">· ${b.age}+</span></span>
      <span class="grow" style="position:relative;height:16px;border-radius:4px;background:var(--soft)"><i style="position:absolute;left:0;top:0;bottom:0;border-radius:4px;width:${Math.max(0, (v - 0.7) / 0.3 * 100)}%;background:var(--blue)"></i></span>
      <b class="small" style="width:56px;text-align:right">${pct(v)}</b></div>`; }).join('')}
    <div class="tiny muted">Шкала начинается с 70%.</div></section>` : '';
  const checks = chapterChecks();
  const acc = checks.length ? Math.round(checks.reduce((a, c) => a + num(c.score, 0), 0) / checks.reduce((a, c) => a + num(c.total, 0), 0) * 100) : 0;
  const learned = (D.words || []).filter(w => w.book_id !== 'case' && (w.st === 'archived' || w.st === 'learned')).length;
  const w90 = words90(), ri = rankIdx(w90), R = RANKS[ri], N = RANKS[ri + 1];
  const done = doneIds().map(id => BOOKS[id]).filter(Boolean);
  const genres = EN() ? [['Love', 'Love'], ['Later life', 'Later life'], ['Gossip', 'Gossip'], ['Sea', 'By the sea'], ['Letters', 'Letters']].map(([k, g]) => [g, done.filter(b => has(b.themes, k)).length])
    : ['Рассказ', 'Сказка', 'Повесть', 'Роман'].map(g => [g, done.filter(b => b.genre === g).length]);
  const gmax = Math.max(1, ...genres.map(g => g[1]));
  return `<div class="page">
    <header class="head"><h1>${L('Мой уровень', 'My level')}</h1><button class="btn ghost small" data-act="bug">${L('Сообщить об ошибке', 'Report a problem')}</button><button class="btn ghost small" data-act="parent">${L('Родителям', 'Family settings')}</button></header>
    ${hero}
    <div class="grid3">
      <div class="card stat"><b>${s.vocab_size ? '≈ ' + fmt(Math.round((EN() ? enSize() : num(s.vocab_size, 0)) / 100) * 100) : done.length}</b><span>${s.vocab_size ? L('слов в словарном запасе', 'words you know') : plural(done.length, 'книга прочитана', 'книги прочитаны', 'книг прочитано', 'story read', 'stories read')}</span></div>
      <div class="card stat"><b>${checks.length ? acc + '%' : '—'}</b><span>${L('верных ответов в проверках', 'right answers in the questions')}</span></div>
      <div class="card stat"><b>${learned}</b><span>${L('новых слов выучено', 'new words learned')}</span></div>
    </div>
    ${covHtml}
    <section class="card stack" style="gap:14px">
      <div class="row" style="gap:16px"><div class="badge" style="width:56px;height:56px;background:${R.bg};color:${R.ink}">${ri + 1}</div>
        <div class="grow"><div class="row" style="gap:8px"><span class="tiny muted">${L('Начитанность · за 3 месяца', 'Reading · last 3 months')}</span>${info('ranks')}</div>
          <b style="font-size:19px">${R.name}</b>
          <div class="bar" style="margin-top:8px"><i style="width:${N ? Math.round((w90 - R.min) / (N.min - R.min) * 100) : 100}%"></i></div>
          <div class="tiny muted" style="margin-top:6px">${N ? L('До «' + N.name + '»: ещё ' + fmt(N.min - w90) + ' слов за 3 месяца', 'To “' + N.name + '”: ' + fmt(N.min - w90) + ' more words in 3 months') : L('Высшее звание!', 'The highest title!')}</div></div></div>
      <div class="ranks">${RANKS.map((k, i) => `<div class="${i < ri ? 'past' : ''}" style="${i === ri ? 'background:' + k.bg + ';color:' + k.ink + ';border-color:transparent' : ''}">${k.name}<small>${i ? '≈ ' + Math.round(k.min / L(6000, 1000)) + L(' кн.', ' stories') : '0'}</small></div>`).join('')}</div>
    </section>
    <section class="card stack"><b>${L('Что читаю', 'What I read')}</b>
      ${genres.map(([g, n]) => `<div class="hbar" title="${g}: ${n}"><span class="n">${g}</span><span class="b"><i style="width:${n ? Math.max(6, n / gmax * 100) : 0}%"></i></span><b style="width:20px;text-align:right">${n}</b></div>`).join('')}
    </section>
  </div>`;
};

// ---------------------------------------------------- vocabulary test ---

/* The level test is a vocabulary test with real age norms (drive/vocab_test.json, built by
   private/prep/build_vocab_test.py). Words and answer options come from the study behind the Russian
   age-of-acquisition norms (Grigoriev et al., 2026): Russian pupils in grades 2, 4, 6, 8 and 10 picked
   the meaning of each word from five options, and the share who got it right is known per grade.
   The test is adaptive: 40 words, each chosen near his current estimate. «Не знаю» counts as wrong
   (the pupils did not guess at random either). Result: the age whose average pupil would do as well. */
const VT_GRID = Array.from({ length: 241 }, (_, i) => -6 + i * 0.05);
function vtP(th, b, c) { return c + (1 - c) / (1 + Math.exp(-(th - b))); }
function vtEstimate(post) {
  const z = post.reduce((a, x) => a + x, 0);
  const m = post.reduce((a, x, i) => a + x * VT_GRID[i], 0) / z;
  const sd = Math.sqrt(post.reduce((a, x, i) => a + x * (VT_GRID[i] - m) ** 2, 0) / z);
  return { th: m, sd };
}
/** Ability on the test scale → age in months (straight lines between the grade averages). */
function vtMonths(V, th) {
  const G = V.grades;
  let k = 0;
  while (k < G.length - 2 && th > G[k + 1].mu) k++;
  const a = G[k], b = G[k + 1];
  const age = a.age + (th - a.mu) / (b.mu - a.mu) * (b.age - a.age);
  return Math.round(Math.max(7, Math.min(17.5, age)) * 12);
}
/** Words native speakers know by that age, from the 30 849-word norms (approximate). */
function vtSize(V, months) {
  const S2 = V.sizes || [], a = months / 12;
  if (!S2.length) return 0;
  if (a <= S2[0][0]) return S2[0][1];
  for (let i = 0; i < S2.length - 1; i++) {
    if (a <= S2[i + 1][0]) return Math.round(S2[i][1] + (a - S2[i][0]) * (S2[i + 1][1] - S2[i][1]));
  }
  return S2[S2.length - 1][1];
}
function vtSeen() { return String(S().vt_seen || '').split(',').filter(Boolean).map(Number); }
function vtNext(T) {
  const { th } = vtEstimate(T.post);
  const pool = T.V.items.filter(x => !T.used.has(x.id) && !T.blocked.has(x.id));
  pool.sort((x, y) => Math.abs(x.b - th) - Math.abs(y.b - th));
  const it = pool[Math.floor(Math.random() * Math.min(4, pool.length))];
  if (!it) return null;
  const order = seeded([0, 1, 2, 3, 4], 'vt' + it.id + today());
  return { id: it.id, w: it.w, b: it.b, opts: order.map(k => it.o[k]), a: order.indexOf(it.a) };
}
/** First test with this vocabulary test: it sets the level (it can be lower than the old test's). */
function vtRecal() { return placed() && !num(S().vt_count, 0); }

VIEWS.test = async () => {
  if (!UI.testTry && placed() && !levelDue() && !(UI.test && UI.test.phase === 'done')) {
    return `<div class="page full">${backBtn('me')}<div class="card big stack"><b style="font-size:22px">Тест уже пройден</b><div class="muted">Следующая проверка уровня — через ${levelDueIn()} ${plural(levelDueIn(), 'день', 'дня', 'дней')}.</div></div></div>`;
  }
  let V;
  try { V = await content('vocab_test.json'); } catch (e) { toast('Не получилось загрузить тест', true); location.hash = '#/me'; return null; }
  if (!UI.test) {
    // Words from earlier tests are left out while there are enough others; the oldest come back first.
    let seen = vtSeen();
    while (seen.length && V.items.length - seen.length < 80) seen = seen.slice(40);
    const prior = VT_GRID.map(t => Math.exp(-0.5 * (t / 2) ** 2));
    UI.test = { phase: 'intro', V, post: prior, used: new Set(), blocked: new Set(seen), seen, log: [], n: V.size || 40,
      recheck: placed() && !UI.testTry, recal: vtRecal() && !UI.testTry, before: langMonths(), trial: !!UI.testTry };
  }
  const T = UI.test;
  T.V = V;
  const head = `<header class="head">${backBtn(T.trial ? 'parent' : 'me')}<h1>${T.trial ? 'Пробный тест · не сохраняется' : T.recheck ? 'Проверка уровня' : 'Тест на уровень'}</h1></header>`;
  if (T.phase === 'intro') return `<div class="page white full">${head}
    <div class="stack" style="gap:16px;font-size:18px;line-height:1.6;max-width:640px">
      <p style="margin:0">${T.n} слов. У каждого — пять вариантов значения, выбери верный. Слова подбираются по ходу теста: если отвечаешь верно, они становятся труднее.</p>
      <p style="margin:0">Если не знаешь слова, нажми «Не знаю» — не угадывай. Тест сравнивает тебя с русскими школьниками разного возраста, которые проходили те же слова, и угаданный ответ сделает результат неточным.</p>
      ${T.recal ? `<p style="margin:0">Это новый тест, точнее прежнего: у него есть настоящие нормы по возрастам. После него уровень будет считаться по нему.</p>` : ''}
      ${T.recheck ? `<p style="margin:0">Около 6 минут. За проверку — +${coins(LEVEL_REWARD)}.</p>` : '<p style="margin:0">Около 6 минут.</p>'}
      <button class="btn" data-act="testGo" style="align-self:flex-start">Начать</button></div></div>`;
  if (T.phase === 'run') {
    if (!T.q) T.q = vtNext(T);
    if (!T.q) { finishTest(); return null; }
    const q = T.q, i = T.log.length;
    return `<div class="page white full">${head}
      <div class="bar" style="height:6px"><i style="width:${Math.round(i / T.n * 100)}%"></i></div>
      <div class="small muted">Слово ${i + 1} из ${T.n}</div>
      <div style="text-align:center;font-size:46px;font-weight:700;padding:56px 0 40px">${esc(q.w)}</div>
      <div class="stack" style="gap:10px;max-width:560px;margin:0 auto;width:100%">
        ${q.opts.map((o, j) => `<button class="opt" style="min-height:60px;font-size:19px" data-act="testPick" data-j="${j}">${esc(o)}</button>`).join('')}
        <button class="btn ghost" style="min-height:56px;font-size:18px;margin-top:8px" data-act="testPick" data-j="-1">Не знаю</button></div></div>`;
  }
  const R = T.result;
  return `<div class="page white full">${head}
    <div class="darkcard stack" style="gap:12px"><span class="muted">${T.trial ? 'Пробный тест (ничего не сохранено). Словарь — как у носителя языка в возрасте' : 'Твой словарь — как у носителя языка в возрасте'}</span>
      <div style="font-size:44px;font-weight:700">${ym(R.tested)}</div>
      ${T.trial ? `<div class="muted">вероятно от ${ym(R.lo)} до ${ym(R.hi)}</div>` : ''}
      ${T.recheck && !T.recal ? `<div class="muted">${R.months > T.before ? 'Уровень: было ' + ym(T.before) + ' → стало ' + ym(R.months) + ' 🎉' : 'Уровень сохранён: ' + ym(R.months)} · +${coins(LEVEL_REWARD)}</div>`
        : T.recal ? `<div class="muted">Теперь твой уровень — ${ym(R.months)} · +${coins(LEVEL_REWARD)}</div>` : ''}
      <div class="muted">${R.right} из ${R.n} слов · словарный запас ≈ ${fmt(Math.round(R.size / 500) * 500)} слов · сравнение с русскими школьниками</div></div>
    <a class="btn" href="#/library" style="align-self:flex-start">Посмотреть книги по силам</a></div>`;
};

function testPick(j) {
  const T = UI.test, q = T.q;
  if (!q) return;
  const ok = j === q.a;
  T.used.add(q.id);
  T.log.push({ id: q.id, ok });
  T.post = T.post.map((x, i) => x * (ok ? vtP(VT_GRID[i], q.b, T.V.c) : 1 - vtP(VT_GRID[i], q.b, T.V.c)));
  const z = Math.max(...T.post); T.post = T.post.map(x => x / z);
  T.q = null;
  if (T.log.length >= T.n) finishTest(); else render();
}

function finishTest() {
  const T = UI.test, V = T.V;
  const { th, sd } = vtEstimate(T.post);
  const tested = vtMonths(V, th);
  const lo = vtMonths(V, th - sd), hi = vtMonths(V, th + sd);
  const size = vtSize(V, tested);
  // The first test of this kind sets the level (it replaces the old, overgenerous estimate). Later checks
  // are blended with the current level (60% test, 40% current) and never lower it. Nothing else moves it.
  const months = T.recal || !T.recheck ? tested
    : Math.max(T.before, Math.round(0.6 * tested + 0.4 * T.before));
  const right = T.log.filter(x => x.ok).length;
  T.result = { months, tested, lo, hi, size, right, n: T.log.length };
  T.phase = 'done';
  if (T.trial) { UI.testTry = false; render(); return; }
  const hist = levelHistory().concat([{ d: today(), k: 'vt', m: months, t: tested, lo, hi, s: size, n: right, of: T.log.length }]);
  const seen = T.seen.concat(T.log.map(x => x.id));
  save(T.recheck ? [ledger('level', LEVEL_REWARD, 'level:' + today())] : [], {
    placement_date: today(), vocab_size: size, lang_months: months, lang_prog: 0,
    placement_count: num(S().placement_count, 0) + 1, vt_count: num(S().vt_count, 0) + 1, vt_seen: seen.join(','),
    level_history: JSON.stringify(hist.slice(-12)),
  });
  render();
}

// ------------------------------------------------ English profile (lang 'en') ---

/* A second kind of user: an adult Russian speaker learning English (settings.lang = 'en', her own
   back end, Drive folder and invitation link). Her screens are in English and she unlocks the app
   with her own PIN. For now: home, her level and the vocabulary test. Her screens replace his where
   EN_VIEWS has one; nothing of his changes.

   Test: Nation's Vocabulary Size Test, bilingual Russian version (Victoria University of Wellington,
   free to use; drive/mum/vocab_test_en.json): an English word in a short sentence, four meanings in
   Russian. Words come from 14 frequency bands of 1000 word families, 10 per band. She sees 5 words
   per band from the commonest up and stops after two weak bands in a row (0 or 1 right of 5); each
   retest takes the next 5 of each band. Size = sum of share right x 1000 over the bands shown. Level:
   CEFR from vocabulary size, after Milton & Alexiou (2009) - approximate, as such tables are. */
const EN = () => S().lang === 'en';
const EN_PER_BAND = 5;
const CEFR = [[0, 'A1', 'Beginner'], [1500, 'A2', 'Elementary'], [2500, 'B1', 'Intermediate'], [3250, 'B2', 'Upper intermediate'], [3750, 'C1', 'Advanced'], [4500, 'C2', 'Proficient']];
function cefrOf(size) { let c = CEFR[0]; CEFR.forEach(x => { if (size >= x[0]) c = x; }); return c; }
const CEFR_TEXT = {
  A1: 'Familiar words and the simplest phrases: introducing yourself, asking the way, reading a price tag.',
  A2: 'Simple conversations about yourself, family and shopping. Short, simple texts with a dictionary.',
  B1: 'Conversations on familiar topics; simple books and letters without a dictionary at every line.',
  B2: 'Easy conversation with native speakers, the news, graded readers and many ordinary books.',
  C1: 'Almost any text or film, including nuance and humour.',
  C2: 'Like an educated native speaker.',
};
const enName = () => String(S().user_name || '').trim();
const enNum = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const enDays = n => n + ' ' + (n === 1 ? 'day' : 'days');
const enDate = iso => { const d = parseIso(iso); return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : iso; };
const EN_VIEWS = {};

function enLevelCard(size, extra) {
  const c = cefrOf(size);
  return `<section class="darkcard stack" style="gap:12px"><span class="muted">Your English level</span>
    <div class="row" style="gap:14px;align-items:baseline"><div style="font-size:54px;font-weight:700;line-height:1">${c[1]}</div><div style="font-size:20px">${c[2]}</div></div>
    <div class="muted">Vocabulary ≈ ${enNum(Math.round(size / 100) * 100)} words${extra || ''}</div>
    <div style="line-height:1.5">${esc(CEFR_TEXT[c[1]])}</div>`;
}
/* Her level: CEFR from the vocabulary size of her last test, plus what she has done since (40 words for
   each finished story, 3 for each word learned in Blitz), so it grows between tests and never drops.
   But reading only shows the level of what is read: B1 stories can take her to the top of B1, not into
   B2 (a B1+ story just into B2). Beyond that only the level test moves her. */
const EN_CAP = { A1: 1499, 'A1+': 1750, A2: 2499, 'A2+': 2750, B1: 3249, 'B1+': 3500, B2: 3749, 'B2+': 4000, C1: 4499, 'C1+': 4750, C2: 5000 };
function enSize() {
  const test = num(S().vocab_size, 0);
  const learned = (D.words || []).filter(w => w.book_id !== 'case' && (w.st === 'archived' || w.st === 'learned')).length;
  const cap = doneIds().reduce((a, id) => Math.max(a, (BOOKS[id] && EN_CAP[BOOKS[id].level]) || 0), 0);
  const grown = test + 40 * doneIds().length + 3 * learned;
  return Math.max(test, Math.min(grown, cap));
}
function enLevelInfo() {
  const size = enSize(), c = cefrOf(size), next = CEFR[CEFR.indexOf(c) + 1];
  return { size, c, next, pct: next ? Math.max(0, Math.min(1, (size - c[0]) / (next[0] - c[0]))) : 1 };
}
function enHero() {
  if (!placed()) return `<section class="darkcard stack" style="gap:14px"><span class="muted">English</span>
    <div style="font-size:26px;font-weight:700;line-height:1.25">Your level appears after the level test</div>
    <a class="btn amber" href="#/test" style="align-self:flex-start">Level test · 10–15 minutes</a></section>`;
  const E = enLevelInfo();
  return `<section class="darkcard stack" style="gap:12px">
    <div class="row" style="gap:10px"><span class="muted">Your English level</span>${info('level')}</div>
    <div class="row" style="gap:14px;align-items:baseline"><div style="font-size:54px;font-weight:700;line-height:1">${E.c[1]}</div><div style="font-size:20px">${E.c[2]}</div></div>
    <div class="bar amber" style="height:8px"><i style="width:${Math.round(E.pct * 100)}%"></i></div>
    <div class="small muted">${E.next ? 'Next: ' + E.next[1] + ' at about ' + enNum(E.next[0]) + ' words. Finished stories and learned words move you up, as far as the level of the stories; the level check does the rest.' : 'The top level!'}</div>
    <div style="line-height:1.5">${esc(CEFR_TEXT[E.c[1]])}</div>
    ${levelDue() ? `<a class="btn amber" href="#/test" style="align-self:flex-start">Level check · +${coins(LEVEL_REWARD)}</a>` : `<div class="small muted">Next level check in ${enDays(levelDueIn())}</div>`}
    ${levelHistory().length > 1 ? `<div class="stack" style="gap:4px">${levelHistory().slice().reverse().map(h => `<div class="small muted">${esc(enDate(h.d))} · ${esc(h.c || '')} · ≈ ${enNum(Math.round(num(h.s, 0) / 100) * 100)} words</div>`).join('')}</div>` : ''}</section>`;
}
function enTestCard() {
  if (!placed()) return `<a class="card row" href="#/test" style="gap:14px"><span style="font-size:28px">🧭</span><div class="grow"><b>Level test · 10–15 minutes</b>
    <div class="small muted">How many English words you know, and what level that is</div></div><span class="pill">Start ›</span></a>`;
  if (!levelDue()) return '';
  return `<a class="card row" href="#/test" style="gap:14px"><span style="font-size:28px">🧭</span><div class="grow"><b>Level check · 10–15 minutes · +${coins(LEVEL_REWARD)}</b>
    <div class="small muted">Three months have passed: let us see how far you have come</div></div><span class="pill">Start ›</span></a>`;
}

EN_VIEWS.test = async () => {
  if (placed() && levelDueIn() > 0 && !(UI.test && UI.test.en && UI.test.phase === 'done')) { location.hash = '#/home'; return null; }
  let V;
  try { V = await content('vocab_test_en.json'); } catch (e) { toast('Could not load the test. Please try again.', true); location.hash = '#/home'; return null; }
  if (!UI.test || !UI.test.en) {
    const round = num(S().vt_count, 0);
    UI.test = { en: true, phase: 'intro', V, band: 0, inBand: [], weak: 0, log: [], bands: [], q: null,
      picks: V.bands.map((b, k) => { const o = seeded(b.items.map((_, i) => i), 'en' + k); return Array.from({ length: Math.min(EN_PER_BAND, o.length) }, (_, i) => o[(round * EN_PER_BAND + i) % o.length]); }) };
  }
  const T = UI.test;
  const head = `<header class="head">${backBtn('home')}<h1>Level test</h1></header>`;
  if (T.phase === 'intro') return `<div class="page white full" lang="en">${head}
    <div class="stack" style="gap:16px;font-size:18px;line-height:1.6;max-width:640px">
      <p style="margin:0">You will see an English word in a short sentence. Choose its meaning from four options in Russian.</p>
      <p style="margin:0">The words go from the most common to rarer ones, five at each step. When they become unfamiliar, the test ends by itself.</p>
      <p style="margin:0">If you don't know a word, tap “I don't know” — please don't guess, or the result will be less accurate.</p>
      <button class="btn" data-act="testGo" style="align-self:flex-start">Start</button></div></div>`;
  if (T.phase === 'run') {
    if (!T.q) {
      const B = V.bands[T.band], it = B && B.items[T.picks[T.band][T.inBand.length]];
      if (!it) { enFinish(); return null; }
      const order = seeded(it.o.map((_, i) => i), 'en' + it.id + today());
      T.q = { id: it.id, w: it.w, ex: it.ex, opts: order.map(k => it.o[k]), a: order.indexOf(it.a) };
    }
    const q = T.q;
    return `<div class="page white full" lang="en">${head}
      <div class="small muted">Step ${T.band + 1} · word ${T.inBand.length + 1} of ${EN_PER_BAND}</div>
      <div style="text-align:center;padding:48px 0 32px"><div style="font-size:46px;font-weight:700">${esc(q.w)}</div>
        ${q.ex ? `<div style="font-size:20px;color:var(--ink2);margin-top:12px">${esc(q.ex)}</div>` : ''}</div>
      <div class="stack" style="gap:10px;max-width:560px;margin:0 auto;width:100%">
        ${q.opts.map((o, j) => `<button class="opt" lang="ru" style="min-height:60px;font-size:19px" data-act="testPick" data-j="${j}">${esc(o)}</button>`).join('')}
        <button class="btn ghost" style="min-height:56px;font-size:18px;margin-top:8px" data-act="testPick" data-j="-1">I don't know</button></div></div>`;
  }
  const R = T.result;
  return `<div class="page white full" lang="en">${head}
    ${enLevelCard(R.size, ' · ' + R.right + ' right out of ' + R.n)}</section>
    <a class="btn" href="#/home" style="align-self:flex-start">Done</a></div>`;
};
function enPick(j) {
  const T = UI.test, q = T.q;
  if (!q) return;
  const ok = j === q.a;
  T.log.push({ id: q.id, ok, band: T.band + 1, guess: !ok && j !== -1 });
  T.inBand.push(ok ? 1 : j === -1 ? 0 : -1);
  T.q = null;
  if (T.inBand.length >= EN_PER_BAND) {
    // Correction for guessing: with 4 options, every 3 wrong picks mean about 1 lucky right one.
    const right = T.inBand.filter(x => x === 1).length, wrong = T.inBand.filter(x => x === -1).length;
    T.bands.push(Math.max(0, right - wrong / 3) / EN_PER_BAND);
    (T.raw = T.raw || []).push([right, wrong]);
    T.weak = right <= 1 ? T.weak + 1 : 0;
    T.band++; T.inBand = [];
    if (T.weak >= 2 || T.band >= T.V.bands.length) return enFinish();
  }
  render();
}
function enFinish() {
  const T = UI.test;
  const size = Math.round(T.bands.reduce((a, x) => a + x * 1000, 0));
  const right = T.log.filter(x => x.ok).length;
  T.result = { size, right, n: T.log.length };
  T.phase = 'done';
  const c = cefrOf(size)[1];
  const hist = levelHistory().concat([{ d: today(), k: 'en', c, s: size, n: right, of: T.log.length, b: (T.raw || []).map(x => x[0]), w: (T.raw || []).map(x => x[1]) }]);
  save([], { placement_date: today(), vocab_size: size, cefr: c, vt_count: num(S().vt_count, 0) + 1, level_history: JSON.stringify(hist.slice(-12)) });
  render();
}

// ------------------------------------------------- level signals (parent) ---

/* What his reading shows about his vocabulary, for the parent only. It never changes the level.
   Word ages come from the age-of-acquisition norms (drive/word_aoa.json: age by which native speakers
   learn the word). Three signals:
   - taps: the words he taps; many that native children learn 2+ years before his level = a warning;
   - Блиц: words never missed, by word age; under 60% at his level = a warning;
   - chapter checks at books of his level or harder: first tries passed; under half = a warning. */
function levelSignals(aoa) {
  const L = langMonths() / 12;
  const words = (D.words || []).filter(w => w.book_id !== 'case');
  const ageOf = w => aoa[w.base];
  const taps = words.filter(w => w.src === 'tap' && ageOf(w) != null).map(ageOf).sort((a, b) => a - b);
  const tapOld = taps.filter(a => a <= L - 2).length;
  const asked = words.filter(w => ageOf(w) != null && (num(w.s, 0) > 0 || num(w.misses, 0) > 0 || w.st !== 'learning'));
  const bands = [[0, 9], [9, 11], [11, 13], [13, 99]].map(([a, b]) => {
    const xs = asked.filter(w => ageOf(w) >= a && ageOf(w) < b);
    return { a, b, n: xs.length, r: xs.length ? xs.filter(w => !num(w.misses, 0)).length / xs.length : 0 };
  });
  const atLevel = asked.filter(w => ageOf(w) > L - 2 && ageOf(w) <= L);
  const atRate = atLevel.length ? atLevel.filter(w => !num(w.misses, 0)).length / atLevel.length : 0;
  const seen = new Set();
  const first = chapterChecks().filter(c => { const k = c.book_id + ':' + c.chapter; if (seen.has(k)) return false; seen.add(k); return true; })
    .filter(c => num((BOOKS[c.book_id] || {}).age, 0) >= Math.floor(L) - 1);
  const firstOk = first.filter(c => num(c.score, 0) >= passMark(num(c.total, 0)) && num(c.total, 0) > 0).length;
  const warn = [];
  if (taps.length >= 20 && tapOld / taps.length > 0.4) warn.push('он часто нажимает слова, которые русские дети знают на 2 года раньше его уровня');
  if (atLevel.length >= 10 && atRate < 0.6) warn.push('в Блице ошибается в словах своего уровня');
  if (first.length >= 4 && firstOk / first.length < 0.5) warn.push('меньше половины проверок глав в книгах его уровня пройдено с первой попытки');
  return { L, taps, tapOld, bands, atLevel: atLevel.length, atRate, first: first.length, firstOk, warn };
}
function signalsHtml() {
  if (UI.aoa === undefined) {
    UI.aoa = null;
    content('word_aoa.json').then(x => { UI.aoa = x || {}; render(); }).catch(() => { UI.aoa = {}; render(); });
  }
  if (!UI.aoa) return '<div class="small muted">Загружаю…</div>';
  const g = levelSignals(UI.aoa);
  const p = x => Math.round(x * 100) + '%';
  const med = g.taps.length ? g.taps[Math.floor(g.taps.length / 2)] : null;
  return `<div class="stack" style="gap:8px">
    ${g.warn.length ? `<div style="color:var(--red,#b3261e)"><b>Похоже, словарь ниже уровня в приложении:</b> ${g.warn.join('; ')}. Уровень в приложении от этого не снижается — стоит выбирать книги попроще.</div>`
      : '<div class="small">Сигналов, что уровень завышен, пока нет.</div>'}
    <div class="small muted">Нажатые слова: ${g.taps.length ? g.taps.length + ', обычно их знают дети ≈ ' + ru(med) + ' лет; ' + p(g.tapOld / g.taps.length) + ' — слова, которые знают к ' + ru(Math.round((g.L - 2) * 10) / 10) + ' годам' : 'пока нет'}.</div>
    <div class="small muted">Блиц, слова без единой ошибки по возрасту усвоения: ${g.bands.map(b => (b.b > 90 ? b.a + '+' : b.a ? b.a + '–' + b.b : 'до ' + b.b) + ' лет — ' + (b.n ? p(b.r) + ' из ' + b.n : '—')).join(' · ')}.</div>
    <div class="small muted">Проверки глав в книгах его уровня: ${g.first ? g.firstOk + ' из ' + g.first + ' с первой попытки' : 'пока нет'}.</div></div>`;
}

// ----------------------------------------------------------- parent ---

// ------------------------------------------------------------- manga ---
/* Manga as prizes: whole volumes are opened with earned coins, in order within a series, and stay open.
   An opened volume is a Ledger row (kind 'manga', ref '<volume id>', minus the price; 0 when a parent opens it),
   so no extra table is needed. Price: manga_vol_price coins (50 by default, about what Kashtanka paid him). Volumes are prepared on the computer by
   private/prep/prep_manga.py (pages in Drive's «Манга», index in manga.json). */
let MANGA = null;
function mangaOn() { return yes(S().manga_on) && !EN(); }
async function loadManga() { MANGA = await content('manga.json'); return MANGA; }
function mangaPrice() { const p = num(S().manga_vol_price, 50); return p > 0 ? p : 50; }
// A parent can lock a volume again: a 'manga_lock' row (refunding what he paid) cancels the last 'manga' row.
function mangaUnlocked(vid) {
  const L2 = (D.ledger || []).filter(l => l.ref === vid);
  return L2.filter(l => l.kind === 'manga').length > L2.filter(l => l.kind === 'manga_lock').length;
}
function mangaOpened() { return [...new Set((D.ledger || []).filter(l => l.kind === 'manga').map(l => l.ref))].filter(mangaUnlocked).length; }
// Chapters of a series, in order; key (volume:chapter) is for reading position and "read" marks.
function mangaFlat(s) { const out = []; s.volumes.forEach(v => v.chapters.forEach((c, i) => out.push({ s, v, c, i, key: v.id + ':' + c.n }))); return out; }
function mangaVols() { return MANGA ? (MANGA.series || []).reduce((a, s) => a.concat(s.volumes.map(v => ({ s, v }))), []) : []; }
function mangaVol(vid) { return mangaVols().find(x => x.v.id === vid); }
function mangaNext(s) { const v = s.volumes.find(y => !mangaUnlocked(y.id)); return v ? { s, v } : null; }
function spendable() { const p = pendingReq(); return balance() - (p ? num(p.mins, 0) : 0); }
function chName(c) { return c.part ? 'Часть ' + c.n : 'Глава ' + c.n + (c.title ? ' · ' + c.title : ''); }
const volName = x => x.s.title + ', том ' + x.v.n;

VIEWS.manga = async () => {
  if (!mangaOn()) { location.hash = '#/home'; return null; }
  try { await loadManga(); } catch (e) {
    return `<div class="page full"><header class="head">${backBtn('home')}<h1>Манга</h1></header><div class="empty">Манга скоро появится.</div></div>`;
  }
  if (drBlocks()) return drLockPage();
  const price = mangaPrice(), avail = spendable(), read = store.get('mread', {}) || {};
  const vol = (s, v) => {
    const open = mangaUnlocked(v.id), nx = mangaNext(s), isNext = nx && nx.v.id === v.id;
    const chs = mangaFlat(s).filter(x => x.v === v);
    const pages = v.pages.length;
    // An open volume reads as one book: one button (from where he stopped), chapters folded away underneath.
    const at = mPos(v), done = chs.filter(x => read[x.key]).length;
    const body = open
      ? `<a class="btn small" href="#/mread/${esc(v.id)}" style="align-self:flex-start">${at > 0 ? 'Продолжить · стр. ' + (at + 1) + ' из ' + pages : 'Читать'} ›</a>
        <details class="mchs"><summary class="small muted">Главы (${chs.length})${done ? ' · прочитано ' + done : ''}</summary><div class="stack" style="gap:6px;margin-top:8px">
        ${chs.map(x => `<a class="mch" href="#/mread/${esc(v.id)}/${x.i}"><span class="grow">${esc(chName(x.c))}</span><span class="small muted">${x.c.end - x.c.start} стр.</span>${read[x.key] ? '<span class="pill green">✓</span>' : '<span class="pill">›</span>'}</a>`).join('')}</div></details>`
      : isNext ? `<div class="small muted">${chs.length} ${plural(chs.length, 'глава', 'главы', 'глав')} · ${pages} стр.</div>
          <button class="btn small" data-act="mangaOpen" data-k="${esc(v.id)}" ${avail < price ? 'disabled' : ''} style="align-self:flex-start">Открыть том · ${coins(price)}</button>
          ${avail < price ? `<div class="small muted">Ещё ${coins(price - avail)} — и том твой</div>` : ''}`
      : `<div class="row small muted" style="gap:6px">${ICON.lock}<span>Откроется после тома ${s.volumes[s.volumes.indexOf(v) - 1].n}</span></div>`;
    return `<div class="mvol ${open ? '' : 'locked'}">${asset(v.cover, 'class="mcover"')}<div class="grow stack" style="gap:8px"><b>Том ${v.n}${v.title ? ' · ' + esc(v.title) : ''}</b>${body}</div></div>`;
  };
  const series = (MANGA.series || []).map(s => `<section class="stack" style="gap:14px"><h2 style="margin:0">${esc(s.title)}</h2>
    ${s.volumes.map(v => vol(s, v)).join('')}</section>`).join('');
  return `<div class="page full"><header class="head">${backBtn('home')}<h1>Манга</h1>
      <div class="coin">${ICON.coin}<b>${balance()}</b><span class="muted">${coinWord(balance())}</span></div></header>
    <div class="small muted">Том открывается за ${coins(price)} и остаётся твоим. Тома идут по порядку.</div>
    ${series || '<div class="empty">Манга скоро появится.</div>'}</div>`;
};

// The reader shows a whole volume as one book: chapters follow each other with no stop in between.
// #/mread/<vol> carries on from where he stopped; #/mread/<vol>/<i> starts at chapter i.
// Where he is: mpos[<vol id>] = page in the volume (older versions kept a page per chapter, under '<vol>:<chapter>').
function mPos(v) {
  const pos = store.get('mpos', {}) || {};
  if (pos[v.id] != null) return Math.max(0, Math.min(num(pos[v.id], 0), v.pages.length - 1));
  let best = 0;
  v.chapters.forEach(c => { const p = pos[v.id + ':' + c.n]; if (p != null) best = Math.max(best, c.start + num(p, 0)); });
  return Math.min(best, v.pages.length - 1);
}
const mChAt = (v, p) => Math.max(0, v.chapters.findIndex(c => p >= c.start && p < c.end));

VIEWS.mread = async r => {
  if (!mangaOn()) { location.hash = '#/home'; return null; }
  try { await loadManga(); } catch (e) { location.hash = '#/manga'; return null; }
  const vx = mangaVol(r.a), ci = r.b === '' ? -1 : num(r.b, 0);
  // ?preview=1: a parent looking at any volume from Family settings. Nothing is opened, paid or marked as read.
  const preview = r.q.get('preview') === '1' && UI.parentOk;
  if (!preview && drBlocks()) { location.hash = '#/manga'; return null; }
  if (!vx || (ci >= 0 && !vx.v.chapters[ci]) || (!preview && !mangaUnlocked(vx.v.id))) { location.hash = preview || UI.parentOk ? '#/parent' : '#/manga'; return null; }
  const v = vx.v, n = v.pages.length;
  const p = ci >= 0 ? v.chapters[ci].start : preview ? 0 : mPos(v);
  UI.m = { s: vx.s, v, n, p, zoom: false, preview, ready: false };
  return `<div class="mreader" id="mr">
    <div class="mtop"><a class="icon-btn" href="${preview ? '#/parent' : '#/manga'}" aria-label="Назад">${ICON.back}</a>
      <b class="grow" id="mtitle" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(vx.s.title)} · том ${v.n}</b>
      <span class="small" id="mcount"></span>
      <button class="icon-btn" data-act="mzoom" aria-label="Увеличить"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M11 8v6M8 11h6"/></svg></button></div>
    <div class="mstage" id="mstage"></div>
    <div class="mhint small">${preview ? 'Просмотр для родителей: ничего не открывается и не отмечается. ' : ''}${vx.s.rtl ? 'Читается справа налево: следующая страница — нажми слева' : 'Следующая страница — нажми справа'}</div>
  </div>`;
};

/** Downloads the whole volume first (progress bar), so every page of every chapter then turns instantly.
 *  Pages already on the device come from its cache, so this is quick the second time. */
async function mLoad() {
  const m = UI.m;
  if (!m || m.ready || m.loading) return;
  m.loading = true;
  const names = m.v.pages.map(q => q.f);
  const bar = (done, total) => {
    if (UI.m !== m) return;
    const stage = $('#mstage');
    if (stage) stage.innerHTML = `<div class="mload stack"><b>Загружаю том…</b><div class="bar" style="width:min(320px,70vw);height:8px"><i style="width:${Math.round(100 * done / total)}%"></i></div><span class="small">${done} из ${total} стр.</span></div>`;
  };
  bar(0, names.length);
  const ok = await fetchAssets(names, bar);
  if (UI.m !== m) return; // he left the reader while it was loading
  m.loading = false;
  if (!ok) {
    const stage = $('#mstage');
    if (stage) stage.innerHTML = '<div class="mload stack"><b>Не получилось загрузить том</b><span class="small">Проверь интернет.</span><button class="btn" data-act="mRetry">Ещё раз</button></div>';
    return;
  }
  m.ready = true;
  mShow();
  // The next volume's first pages, quietly, if it is open.
  const vs = m.s.volumes, nx = vs[vs.indexOf(m.v) + 1];
  if (nx && (m.preview || mangaUnlocked(nx.id))) fetchAssets(nx.pages.slice(0, 4).map(q => q.f));
}
function mShow() {
  const m = UI.m, stage = $('#mstage');
  if (!m || !stage) return;
  if (!m.ready) { mLoad(); return; }
  stage.classList.toggle('zoomed', m.zoom);
  if (m.p >= m.n) {
    // End of the volume: the next volume, open or to be opened.
    const vs = m.s.volumes, nx = vs[vs.indexOf(m.v) + 1], price = mangaPrice();
    const next = !nx ? '<div class="muted">Это последний том, который есть. Новые появятся позже.</div>'
      : m.preview || mangaUnlocked(nx.id) ? `<a class="btn" href="#/mread/${esc(nx.id)}${m.preview ? '/0?preview=1' : ''}">Том ${nx.n} ›</a>`
      : `<button class="btn" data-act="mangaOpen" data-k="${esc(nx.id)}" ${spendable() < price ? 'disabled' : ''}>Открыть том ${nx.n} · ${coins(price)}</button>`;
    stage.innerHTML = `<div class="mend stack"><b style="font-size:26px">Том прочитан</b>${next}<a class="btn ghost" href="${m.preview ? '#/parent' : '#/manga'}" style="color:#FFFFFF;border-color:#2B3344">${m.preview ? 'Назад к настройкам' : 'Ко всей манге'}</a></div>`;
    $('#mcount').textContent = '';
    return;
  }
  const pg = m.v.pages[m.p], c = m.v.chapters[mChAt(m.v, m.p)];
  stage.innerHTML = `<img src="${ASSETS[pg.f]}" alt="Страница ${m.p + 1}" class="${m.zoom ? 'z' : ''}" style="aspect-ratio:${pg.w}/${pg.h}">`;
  $('#mcount').textContent = (m.p + 1) + ' / ' + m.n;
  const t = $('#mtitle');
  if (t && c) t.textContent = m.s.title + ' · том ' + m.v.n + ' · ' + chName(c);
  if (m.preview) return;
  const pos = store.get('mpos', {}) || {};
  pos[m.v.id] = m.p;
  store.set('mpos', pos);
  // A chapter counts as read when he reaches its last page.
  if (c && m.p === c.end - 1) { const key = m.v.id + ':' + c.n, rd = store.get('mread', {}) || {}; if (!rd[key]) { rd[key] = today(); store.set('mread', rd); } }
}
function mTurn(d) {
  const m = UI.m;
  if (!m) return;
  const p = Math.max(0, Math.min(m.n, m.p + d));
  if (p === m.p) return;
  m.p = p; m.zoom = false;
  mShow();
  $('#mstage').scrollTo(0, 0);
}
function mAttach() {
  const stage = $('#mstage');
  if (!stage || stage.dataset.on) return;
  stage.dataset.on = '1';
  const fwd = () => (UI.m && UI.m.s.rtl ? -1 : 1); // which screen side is "back"
  stage.addEventListener('click', e => {
    if (!UI.m || !UI.m.ready || UI.m.zoom || e.target.closest('a,button')) return;
    const x = e.clientX / window.innerWidth;
    if (x < 0.35) mTurn(-fwd());
    else if (x > 0.65) mTurn(fwd());
  });
  let x0 = null, y0 = null;
  stage.addEventListener('touchstart', e => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; y0 = x0 == null ? null : e.touches[0].clientY; }, { passive: true });
  stage.addEventListener('touchend', e => {
    if (x0 == null || !UI.m || !UI.m.ready || UI.m.zoom) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) mTurn(dx < 0 ? fwd() : -fwd());
    x0 = null;
  }, { passive: true });
}
document.addEventListener('keydown', e => {
  if (!UI.m || !UI.m.ready || route().name !== 'mread' || /input|textarea/i.test(e.target.tagName)) return;
  const f = UI.m.s.rtl ? -1 : 1;
  if (e.key === 'ArrowRight') mTurn(f);
  if (e.key === 'ArrowLeft') mTurn(-f);
  if (e.key === ' ') mTurn(1);
});
// Parent: every volume, whether he has opened it, and a preview (nothing is opened or paid).
function mangaParentHtml() {
  if (!MANGA) { loadManga().then(() => { if (route().name === 'parent') render(); }).catch(() => {}); return '<div class="small muted" style="margin-top:8px">Манга загружается…</div>'; }
  const vs = mangaVols();
  if (!vs.length) return '<div class="small muted" style="margin-top:8px">Томов пока нет: их добавляет prep_manga.py.</div>';
  return '<div class="stack" style="gap:6px;margin-top:10px">' + vs.map(x => `<div class="row" style="gap:10px"><span class="grow small">${esc(volName(x))}</span>${mangaUnlocked(x.v.id)
    ? '<span class="pill green">открыт</span>' : '<span class="pill">закрыт</span>'}<a class="btn ghost small" href="#/mread/${esc(x.v.id)}/0?preview=1">Посмотреть</a></div>`).join('') + '</div>';
}

VIEWS.parent = () => {
  if (!UI.parentOk) { setTimeout(() => openPin(), 0); return VIEWS.me(); }
  const s = S();
  const pend = pendingReq();
  const cur = BOOKS[s.cur_book];
  const words = D.words || [];
  const tricky = words.filter(w => num(w.misses, 0) > 0).sort((a, b) => num(b.misses, 0) - num(a.misses, 0)).slice(0, 3).map(w => w.base);
  const reviews = doneRows().filter(p => p.review || num(p.stars, 0));
  const step = (label, key, d, min, max, show) => `<div class="stepper"><span class="grow">${label}</span>
    <button data-act="pset" data-k="${key}" data-d="${-d}" data-min="${min}" data-max="${max}" aria-label="Меньше">−</button><b class="v">${show(num(s[key], 0))}</b>
    <button data-act="pset" data-k="${key}" data-d="${d}" data-min="${min}" data-max="${max}" aria-label="Больше">+</button></div>`;
  const c = cfg();
  const log = (D.ai_log || []).slice().reverse().slice(0, 10);
  return `<div class="page white full">
    <header class="head">${backBtn('me')}<h1>Для родителей</h1></header>
    ${screenOn() || pend ? `<section class="card stack" style="background:var(--bg);border:0">
      ${pend ? `<div class="row wrap"><div class="grow"><b style="font-size:18px">Просит ${String(pend.mins) === '60' ? '1 час' : pend.mins + ' мин'}</b>
        <div class="small muted">Баланс: ${coins(balance())}. После подтверждения здесь одобрите столько же минут в «Экранном времени».</div></div>
        <button class="btn ghost small" data-act="decide" data-id="${pend.id}" data-ok="0">Отклонить</button>
        <button class="btn small" data-act="decide" data-id="${pend.id}" data-ok="1">Одобрить</button></div>`
        : `<div>Запросов нет. Баланс: ${coins(balance())}.</div>`}
    </section>` : `<section class="card" style="background:var(--bg);border:0">Баланс: ${coins(balance())}.</section>`}
    ${cur ? `<section class="row"><div class="grow"><b>${esc(cur.title)}</b><div class="small muted">${yes(s.locked) ? 'Закреплена до конца. Следующая: ' + (s.next_book && BOOKS[s.next_book] ? '«' + BOOKS[s.next_book].short + '»' : 'пока не выбрана') + '.' : 'Открепили: можно сменить книгу сейчас.'}</div></div>
      <button class="btn ghost small" data-act="toggleLock">${yes(s.locked) ? 'Разрешить сменить' : 'Закрепить снова'}</button></section>` : ''}
    <section class="stack" style="padding-top:18px;border-top:1px solid var(--line)"><h2 style="margin:0">Уровень языка</h2>
      <div class="grid3">
        <div class="fact"><b>${calibrated() ? ym(langMonths()) : 'после 3 проверок'}</b><span class="tiny muted">читает как ребёнок-носитель этого возраста; ему ${ym(hisMonths())}</span></div>
        <div class="fact"><b>${s.vocab_size ? '≈ ' + fmt(num(s.vocab_size, 0)) : '—'}</b><span class="tiny muted">${s.placement_date ? 'словарный запас по тесту от ' + esc(s.placement_date) : 'тест на уровень не пройден'}</span></div>
        ${(() => { const h = levelHistory().slice(-1)[0]; if (!h) return '';
          if (h.k === 'vt') return `<div class="fact"><b>${ym(h.t)}</b><span class="tiny muted">тест словаря ${esc(h.d)}: ${h.n} из ${h.of} слов; вероятно от ${ym(h.lo)} до ${ym(h.hi)}</span></div>`;
          if (h.r == null) return '';
          return `<div class="fact"><b>${ym(h.r)} / ${ym(h.v)}</b><span class="tiny muted">последний тест: чтение / словарь (засчитано меньшее)${h.fa >= 3 ? ' · «узнал» ' + h.fa + ' выдуманных слов из 16 — словарь, возможно, завышен' : ''}</span></div>`; })()}
        <div class="fact"><b>${words.filter(w => w.st === 'learning').length} / ${words.filter(w => w.st === 'archived').length} / ${words.filter(w => w.st === 'learned').length}</b><span class="tiny muted">слов учит / отдыхают / выучено</span></div>
      </div>
      ${tricky.length ? '<div class="small">Чаще всего ошибается: ' + tricky.map(esc).join(', ') + '.</div>' : ''}
      <h3 style="margin:8px 0 0">Как уровень подтверждается в чтении</h3>
      ${signalsHtml()}
      ${step('Уровень языка (поправить)', 'lang_months', 1, 72, 192, v => ym(v))}
      <div class="row" style="gap:10px"><span class="tiny muted">Версия приложения: ${APP_VERSION}</span><button class="btn ghost small" data-act="update">Обновить приложение</button></div>
      <div class="row"><span class="grow small muted">Скорость чтения (ему не показывается): ${wpm()} сл/мин</span>${s.placement_date ? (levelDue() ? '' : '<button class="btn ghost small" data-act="retest">Проверить уровень сейчас</button>') : ''}<button class="btn ghost small" data-act="vtTry">Пройти тест самому</button></div>
    </section>
    <section class="stack" style="padding-top:18px;border-top:1px solid var(--line);gap:0"><h2 style="margin:0 0 6px">Награды</h2>
      ${step('Монет за минуту чтения', 'ratio', 0.1, 0.1, 2, v => ru(v))}
      ${step('Вся книга (финальная проверка)', 'final_pct', 10, 0, 200, v => '+' + v + '% от глав')}
      ${step('Раунд Блица (за 20+ верных вдвое)', 'blitz_reward', 1, 0, 10, v => coins(v))}
      ${step('Блиц-неделя: бонус за 7 дней из 7', 'blitz_week', 5, 0, 60, () => bzWeekTiers().map(([n, r]) => n + ' дн. +' + r).join(' · '))}
      ${wTasks().length ? step('Готовый текст в Мастерской', 'write_reward', 5, 0, 100, v => coins(v)) + step('Работа над ошибками (раз в день)', 'drill_reward', 1, 0, 30, v => coins(v)) + step('«Мои ошибки»-неделя: бонус за 7 дней из 7', 'drill_week', 5, 0, 60, () => drWeekTiers().map(([n, r]) => n + ' дн. +' + r).join(' · ')) + (mangaOn() ? step('Книги и манга — после работы над ошибками', 'drill_gate', 1, 0, 1, v => v ? 'нужно' : 'не нужно') : '') : ''}
      <div class="grid4" style="grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-top:14px">${[[-2, 'на 2+ года проще'], [-1, 'на год проще'], [0, 'его уровень'], [1, 'на год сложнее'], [2, 'на 2 года сложнее (предел)']].map(([d, l]) => `<div class="fact" style="text-align:center"><b>×${ru(MULT[String(d)])}</b><span class="tiny muted">${l}</span></div>`).join('')}</div>
      <div class="stepper"><span class="grow">Обмен на экранное время</span><button class="btn small ${screenOn() ? 'ghost' : ''}" data-act="toggleScreen" style="width:auto">${screenOn() ? 'Выключить' : 'Включить'}</button></div>
      <div class="stepper"><span class="grow">Манга за монеты</span><button class="btn small ${yes(s.manga_on) ? 'ghost' : ''}" data-act="toggleManga" style="width:auto">${yes(s.manga_on) ? 'Выключить' : 'Включить'}</button></div>
      ${yes(s.manga_on) ? step('Цена тома манги', 'manga_vol_price', 5, 5, 300, v => coins(v)) + mangaParentHtml() : ''}
      <div class="row" style="margin-top:14px"><span class="grow">Поправить баланс</span><button class="btn ghost small" data-act="adjust" data-m="-5">−5</button><button class="btn ghost small" data-act="adjust" data-m="5">+5</button></div>
    </section>
    ${writeParentHtml()}
    ${fzOn() && (D.forsazh || []).some(x => x.unit && fzUnit(x.unit)) ? fzParentHtml() : ''}
    <section class="stack" style="padding-top:18px;border-top:1px solid var(--line);gap:0"><h2 style="margin:0 0 6px">Вопросы к ИИ</h2>
      <div class="stepper"><span class="grow">Вопросы о книгах (Gemini)</span><button class="btn small ${aiOn() ? 'ghost' : ''}" data-act="toggleAi" style="width:auto">${aiOn() ? 'Выключить' : 'Включить'}</button></div>
      ${step('Вопросов в день', 'ai_per_day', 5, 0, 50, v => v ? v + '' : 'без ограничения')}
      ${log.length ? '<div class="stack" style="margin-top:12px">' + log.map(l => `<div class="small"><b>${esc((BOOKS[l.book_id] || {}).short || l.book_id)}${l.chapter ? ', гл. ' + esc(l.chapter) : ''}:</b> ${esc(l.question)}<div class="muted" style="margin-top:2px">${esc(String(l.answer).slice(0, 220))}${String(l.answer).length > 220 ? '…' : ''}</div></div>`).join('') + '</div>' : ''}
    </section>
    ${reviews.length ? `<section class="stack" style="padding-top:18px;border-top:1px solid var(--line)"><h2 style="margin:0">Отзывы</h2>${reviews.map(p => `<div><b>${esc((BOOKS[p.book_id] || {}).short || p.book_id)}</b> ${'★'.repeat(num(p.stars, 0))}<div class="review" style="font-size:15px">${p.review ? '«' + esc(p.review) + '»' : ''}</div></div>`).join('')}</section>` : ''}
    ${(D.bugs || []).length ? `<section class="stack" style="padding-top:18px;border-top:1px solid var(--line)"><h2 style="margin:0">Сообщения об ошибках</h2>${(D.bugs || []).slice().reverse().slice(0, 10).map(x => `<div class="small"><b>${esc(x.date)}</b> · <span class="muted">${esc(x.where)}</span><div>${esc(x.text)}</div></div>`).join('')}</section>` : ''}
    <section class="stack" style="padding-top:18px;border-top:1px solid var(--line)"><h2 style="margin:0">Подключение</h2>
      <input class="field" id="cfgApi" placeholder="Адрес веб-приложения (…/exec)" value="${esc(c.api)}">
      <input class="field" id="cfgKey" placeholder="APP_KEY" value="${esc(c.key)}">
      <div class="row wrap"><button class="btn small" data-act="connect">Подключить</button>
        ${c.api ? '<button class="btn ghost small" data-act="copyLink">Скопировать ссылку-приглашение</button>' : ''}
        <button class="btn ghost small" data-act="newPin">Сменить PIN</button></div>
    </section>
  </div>`;
};

// ------------------------------------------------------------ sheets ---

function openSheet(html, center) {
  const w = $('#sheet');
  w.className = 'sheet-wrap' + (center ? ' center' : '');
  w.innerHTML = '<div class="sheet">' + html + '</div>';
  w.hidden = false;
  hydrate();
}
function closeSheet() { const w = $('#sheet'); w.hidden = true; w.innerHTML = ''; }

function openPin(mode) {
  UI.pin = '';
  UI.pinMode = mode || (S().pin_set ? 'enter' : 'new');
  drawPin();
}
function drawPin() {
  if (String(UI.pinMode).indexOf('en') === 0) {
    $('#view').innerHTML = `<div class="page full" style="max-width:420px;padding-top:90px">
      <div style="font-size:30px;font-weight:700;text-align:center">${UI.pinMode === 'en-new' ? 'Choose a 4-digit PIN' : 'Enter your PIN'}</div>
      ${UI.pinMode === 'en-new' ? '<div class="muted" style="text-align:center">You will enter it each time you open the app, so your results stay private.</div>' : ''}
      <div class="pindots">${[0, 1, 2, 3].map(i => '<i class="' + (i < UI.pin.length ? 'on' : '') + '"></i>').join('')}</div>
      <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-act="pinKey" data-k="${n}">${n}</button>`).join('')}
        <span></span><button data-act="pinKey" data-k="0">0</button><button data-act="pinKey" data-k="del" aria-label="Delete">⌫</button></div></div>`;
    return;
  }
  const title = { enter: 'PIN для родителей', new: 'Придумайте PIN (4 цифры)', change: 'Новый PIN (4 цифры)' }[UI.pinMode];
  openSheet(`<h3 style="text-align:center">${title}</h3>
    <div class="pindots">${[0, 1, 2, 3].map(i => '<i class="' + (i < UI.pin.length ? 'on' : '') + '"></i>').join('')}</div>
    <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-act="pinKey" data-k="${n}">${n}</button>`).join('')}
      <button data-act="closeSheet" style="font-size:15px">Отмена</button><button data-act="pinKey" data-k="0">0</button><button data-act="pinKey" data-k="del" aria-label="Стереть">⌫</button></div>`, true);
}
async function pinDone() {
  const pin = UI.pin;
  if (UI.pinMode === 'en-enter' || UI.pinMode === 'en-new') {
    const res = UI.pinMode === 'en-enter' ? await run('parent', { op: 'check', pin }) : await run('parent', { op: 'pinSet', pin: '', newPin: pin });
    if (res && (res.ok || UI.pinMode === 'en-new')) { if (UI.pinMode === 'en-new') { D = res; saveCache(); } UI.enOk = true; UI.pinMode = ''; render(); }
    else { UI.pin = ''; drawPin(); }
    return;
  }
  if (UI.pinMode === 'enter') {
    const res = await run('parent', { op: 'check', pin });
    if (res && res.ok) { UI.parentOk = true; UI.parentPin = pin; closeSheet(); location.hash = '#/parent'; render(); }
    else { UI.pin = ''; drawPin(); }
  } else {
    const res = await run('parent', { op: 'pinSet', pin: UI.parentPin || '', newPin: pin });
    if (res) { D = res; saveCache(); UI.parentOk = true; UI.parentPin = pin; closeSheet(); toast('PIN сохранён'); location.hash = '#/parent'; render(); }
    else { UI.pin = ''; drawPin(); }
  }
}
async function parentCall(payload, okMsg) {
  const res = await run('parent', Object.assign({ pin: UI.parentPin }, payload));
  if (res && res.settings) { D = res; saveCache(); if (okMsg) toast(okMsg); render(); }
  return res;
}

/* Parent settings change on screen at once; they are sent together a moment after the last tap,
   so the + and − buttons never wait for the server. */
let pendingSet = {}, setTimer = 0;
function setNow(set, okMsg) {
  Object.assign(D.settings, set);
  Object.assign(pendingSet, set);
  saveCache(); render();
  clearTimeout(setTimer);
  setTimer = setTimeout(async () => {
    const send = pendingSet; pendingSet = {};
    const res = await run('parent', { pin: UI.parentPin, op: 'settings', set: send });
    if (res && res.settings) { D = res; Object.assign(D.settings, pendingSet); saveCache(); if (okMsg) toast(okMsg); }
    else { Object.assign(pendingSet, send); toast('Не сохранилось. Попробуйте ещё раз.', true); }
    if (location.hash.indexOf('parent') > -1) render();
  }, 700);
}

function connectFromLink(q) {
  const api = q.get('api'), key = q.get('key');
  if (api && key) { store.set('cfg', { api, key }); localStorage.removeItem(NS + 'cache'); D = null; toast('Подключено'); }
  history.replaceState(null, '', location.pathname + '#/home');
  load();
}

// ------------------------------------------------------------ events ---

const ACTS = {
  info: el => openSheet('<div style="font-size:18px;line-height:1.55">' + esc((EN() && INFO_EN[el.dataset.k]) || INFO[el.dataset.k] || '') + '</div><button class="btn dark" data-act="closeSheet" style="align-self:flex-end">' + L('Понятно', 'Got it') + '</button>', true),
  closeSheet: () => closeSheet(),
  zoom: el => {
    const w = $('#sheet');
    w.className = 'sheet-wrap';
    w.innerHTML = '<div class="zoom" data-act="closeSheet"><img src="' + esc(el.src) + '" alt=""></div>';
    w.hidden = false;
  },
  author: el => {
    const A = AUTHORS[el.dataset.id];
    if (!A) return;
    const books = Object.keys(BOOKS).filter(id => BOOKS[id].author === el.dataset.id);
    openSheet(`<div class="row" style="align-items:flex-start;gap:20px">
      ${A.portrait ? asset(A.portrait, 'style="width:120px;height:150px;object-fit:cover;object-position:top;border-radius:10px;flex-shrink:0"') : `<div class="avatar" style="width:120px;height:150px;border-radius:10px;font-size:44px;font-weight:700">${esc(A.name[0])}</div>`}
      <div class="grow stack" style="gap:6px"><b style="font-size:26px">${esc(A.name)}</b><span class="muted">${esc(A.years)}</span><div style="font-size:17px;line-height:1.55;color:var(--ink2);margin-top:4px">${esc(A.bio)}</div></div>
      <button class="icon-btn" data-act="closeSheet" aria-label="${L('Закрыть', 'Close')}">${ICON.close}</button></div>
      <b>${L('В библиотеке', 'In the library')}</b><div class="row wrap">${books.map(id => `<a class="pill" href="#/book/${id}">${esc(BOOKS[id].short)}</a>`).join('')}</div>`);
  },
  genre: el => { UI.genre = el.dataset.k; render(); },
  len: el => { UI.len = el.dataset.k; render(); },
  shelfSort: el => { UI.shelfSort = el.dataset.k; render(); },
  heart: el => {
    const id = el.dataset.id, list = shortlist();
    const on = list.indexOf(id) > -1;
    const next = on ? list.filter(x => x !== id) : list.concat([id]);
    const set = { shortlist: next.join(',') };
    if (on && S().next_book === id) set.next_book = '';
    if (!on) bump('hearts');
    save([], set);
    render();
  },
  pickNext: el => {
    const id = el.dataset.id, s = S();
    const set = { next_book: s.next_book === id ? '' : id };
    if (shortlist().indexOf(id) < 0) { set.shortlist = shortlist().concat([id]).join(','); bump('hearts'); }
    save([], set);
    render();
  },
  startBook: el => {
    const id = el.dataset.id;
    if (!BOOKS[id].ready) return toast(L('Эту книгу я ещё готовлю', 'This story is not ready yet'));
    // Starting a book locks it again until it is finished.
    const set = { cur_book: id, locked: true, shortlist: shortlist().filter(x => x !== id).join(',') };
    if (S().next_book === id) set.next_book = '';
    save([{ t: 'Progress', rows: [Object.assign({ book_id: id, status: 'reading', started: today(), chapters_passed: 0 }, progressOf(id) || {}, { updated: today() })] }], set);
    location.hash = '#/home';
  },
  newCard: () => { save([], { bingo_card: num(S().bingo_card, 1) + 1 }); toast(L('Новая карточка бинго!', 'New bingo card!')); render(); },
  // Bug report: what he writes, plus where he was (screen, book, chapter, page) and the app version.
  bug: () => {
    const R = UI.r;
    UI.bugWhere = R ? 'читалка: ' + R.id + ', глава ' + R.n + ', стр. ' + (R.page + 1) + (R.look ? ' (листаю)' : '') : '#' + (location.hash.replace(/^#\/?/, '') || 'home');
    const en = EN();
    openSheet(`<h3>${en ? 'Report a problem' : 'Сообщить об ошибке'}</h3>
      <div class="small muted">${en ? 'What went wrong? For example: a typo, a wrong answer in the test, a button that does not work.' : 'Что не так? Например: опечатка, неверный ответ в проверке, что-то не нажимается.'}</div>
      <textarea id="bugText" rows="5" style="width:100%;font:inherit;font-size:17px;padding:10px;border-radius:10px;border:1px solid var(--line)"></textarea>
      <div class="tiny muted">${en ? 'Where' : 'Место'}: ${esc(UI.bugWhere)}</div>
      <div class="row" style="gap:10px;justify-content:flex-end"><button class="btn ghost" data-act="closeSheet">${en ? 'Cancel' : 'Отмена'}</button><button class="btn" data-act="bugSend">${en ? 'Send' : 'Отправить'}</button></div>`);
    setTimeout(() => { const t = $('#bugText'); if (t) t.focus(); }, 50);
  },
  bugSend: () => {
    const t = $('#bugText'), text = t ? t.value.trim() : '';
    if (!text) return toast(EN() ? 'Please describe what happened' : 'Напиши, что случилось', true);
    save([{ t: 'Bugs', rows: [{ id: rid(), date: today(), where: UI.bugWhere || '', text: text.slice(0, 2000), app: 'v' + APP_VERSION, device: navigator.userAgent.slice(0, 200) }] }]);
    closeSheet();
    toast(EN() ? 'Thank you! Sent.' : 'Спасибо! Отправлено');
  },
  redeem: () => {
    const bal = balance();
    openSheet(`<h3>Экранное время · есть ${coins(bal)}</h3><div class="muted">1 монета = 1 минута экрана</div>
      <div class="grid2">${[[15, '15 мин'], [60, '1 час']].map(([m, l]) => `<button class="btn ${bal < m ? '' : 'ghost'}" style="min-height:72px;font-size:20px" data-act="sendRequest" data-m="${m}" ${bal < m ? 'disabled' : ''}>${l}</button>`).join('')}</div>
      <button class="btn ghost" data-act="closeSheet" style="align-self:flex-end">Отмена</button>`);
  },
  sendRequest: async el => {
    const res = await run('request', { mins: Number(el.dataset.m) });
    if (res) { D = res; saveCache(); closeSheet(); toast('Запрос отправлен родителю'); render(); }
  },
  // reader
  pg: el => turnPage(Number(el.dataset.d)),
  tts: () => { if (TTS.on) ttsStop(); else ttsStart(); },
  sayWord: el => sayWord(el.dataset.t),
  ttsRate: el => { store.set('tts_rate', Number(el.dataset.v)); $('#rpanel').innerHTML = aaPanel(); sayWord('This is how fast I will read.'); },
  word: el => { if (UI.r) UI.r.lastWord = sentenceAround(el.closest('p') ? el.closest('p').textContent : '', el.textContent); tapWord(el.dataset.id); },
  closePanel: () => closePanel(),
  toc: () => { const p = $('#rpanel'); if (UI.r.toc) { closePanel(); return; } closePanel(); UI.r.toc = true; p.innerHTML = tocPanel(); },
  aa: () => { const p = $('#rpanel'); if (UI.r.aa) closePanel(); else { closePanel(); UI.r.aa = true; p.innerHTML = aaPanel(); } },
  pref: el => {
    UI.r.prefs[el.dataset.k] = el.dataset.v;
    store.set('rprefs', UI.r.prefs);
    if (el.dataset.k === 'theme') $('#reader').className = 'reader ' + el.dataset.v;
    $('#rpanel').innerHTML = aaPanel();
    UI.r.frac = UI.r.page / UI.r.pages; UI.r.page = -1;
    layoutReader(false);
  },
  fontsize: el => {
    UI.r.prefs.size = Math.max(0, Math.min(5, UI.r.prefs.size + Number(el.dataset.d)));
    store.set('rprefs', UI.r.prefs);
    $('#rpanel').innerHTML = aaPanel();
    UI.r.frac = UI.r.page / UI.r.pages; UI.r.page = -1;
    layoutReader(false);
  },
  // AI
  chat: () => (UI.r.chat ? closePanel() : openChat('')),
  askStarter: el => openChat(el.dataset.q, !/: $/.test(el.dataset.q)),
  askSend: () => { const i = $('#askInput'); if (i && i.value.trim()) askAI(i.value); },
  askWord: el => { UI.chat.focus = { phrase: el.dataset.base, sentence: (UI.r && UI.r.lastWord) || '' }; openChat(EN() ? 'What does “' + el.dataset.base + '” mean here? Please explain in very simple English.' : 'Что значит «' + el.dataset.base + '» в этом месте?', true); },
  askSel: el => { hideAskSel(); const t = el.dataset.text; UI.chat.focus = { phrase: t, sentence: el.dataset.ctx || t }; try { window.getSelection().removeAllRanges(); } catch (e) { /* ignore */ } openChat(EN() ? 'What does “' + t + '” mean here?' : 'Что значит «' + t + '» здесь?', false); },
  askBook: el => {
    const i = $('#askBook');
    if (!i || !i.value.trim()) return;
    if (!UI.chat || UI.chat.key !== 'book:' + el.dataset.id) UI.chat = { key: 'book:' + el.dataset.id, msgs: [], busy: false };
    askAI(i.value, 'book', el.dataset.id);
  },
  // checks
  answer: el => { const C = UI.check[el.dataset.key]; if (C.done) return; C.answers[el.dataset.i] = Number(el.dataset.j); render(); },
  submitCheck: el => submitCheck(el.dataset.key),
  retryCheck: el => { const t = store.get('tries', {}); t[el.dataset.key] = (t[el.dataset.key] || 0) + 1; store.set('tries', t); delete UI.check[el.dataset.key]; render(); window.scrollTo(0, 0); },
  // blitz
  bzStart: () => bzStart(),
  bzPick: el => bzPick(Number(el.dataset.j)),
  bzAgain: () => { UI.bz = null; render(); },
  // placement test
  testGo: () => { UI.test.phase = 'run'; render(); },
  testPick: el => (UI.test && UI.test.en ? enPick : testPick)(Number(el.dataset.j)),
  // quests, reviews
  claim: el => { save([ledger('quest', Number(el.dataset.r), el.dataset.ref)]); toast('+' + coins(Number(el.dataset.r))); render(); },
  star: el => { UI.draftStars = Number(el.dataset.n); const t = $('#reviewText'); const keep = t ? t.value : ''; render(); const t2 = $('#reviewText'); if (t2) t2.value = keep; },
  saveReview: el => {
    const id = el.dataset.id, t = $('#reviewText');
    save([{ t: 'Progress', rows: [Object.assign({}, progressOf(id), { book_id: id, stars: UI.draftStars, review: t ? t.value.trim() : '', updated: today() })] }]);
    UI.draftStars = 0;
    toast(L('Спасибо!', 'Thank you!'));
    render();
  },
  // parent
  parent: () => (UI.parentOk ? (location.hash = '#/parent') : openPin()),
  pinKey: el => {
    if (el.dataset.k === 'del') UI.pin = UI.pin.slice(0, -1);
    else if (UI.pin.length < 4) UI.pin += el.dataset.k;
    drawPin();
    if (UI.pin.length === 4) setTimeout(pinDone, 150);
  },
  newPin: () => openPin('change'),
  decide: el => parentCall({ op: 'decide', id: el.dataset.id, approve: el.dataset.ok === '1' }, el.dataset.ok === '1' ? 'Одобрено. Теперь одобрите в «Экранном времени».' : 'Отклонено'),
  toggleLock: () => setNow({ locked: !yes(S().locked) }),
  toggleAi: () => setNow({ ai_enabled: !aiOn() }),
  toggleManga: () => setNow({ manga_on: !yes(S().manga_on) }),
  toggleScreen: () => setNow({ screen_on: !screenOn() }),
  mRetry: () => { if (UI.m) { UI.m.loading = false; mLoad(); } },
  mangaOpen: el => {
    const x = mangaVol(el.dataset.k), price = mangaPrice();
    if (!x) return;
    const nx = mangaNext(x.s);
    if (!nx || nx.v.id !== x.v.id) return toast(nx ? 'Сначала том ' + nx.v.n : 'Уже открыто');
    if (drBlocks()) return toast(drGateLine());
    if (spendable() < price) return toast('Не хватает монет', true);
    openSheet(`<h3>Открыть том ${x.v.n}?</h3><div class="muted">${esc(volName(x))}: ${x.v.chapters.length} ${plural(x.v.chapters.length, 'глава', 'главы', 'глав')}. Спишется ${coins(price)} из ${balance()}. Том останется твоим.</div>
      <div class="row" style="justify-content:flex-end;gap:10px"><button class="btn ghost" data-act="closeSheet">Отмена</button><button class="btn" data-act="mangaBuy" data-k="${esc(x.v.id)}">Открыть</button></div>`, true);
  },
  mangaBuy: el => {
    const x = mangaVol(el.dataset.k), price = mangaPrice();
    closeSheet();
    if (!x) return;
    if (!mangaUnlocked(x.v.id)) {
      if (drBlocks()) return toast(drGateLine());
      if (spendable() < price) return toast('Не хватает монет', true);
      save([ledger('manga', -price, x.v.id, volName(x))]);
    }
    location.hash = '#/mread/' + x.v.id;
  },
  mzoom: () => { if (!UI.m) return; UI.m.zoom = !UI.m.zoom; mShow(); },
  // Makes the next level check due now (with a version he hasn't seen), instead of waiting 3 months.
  // The parent tries the test: nothing is saved and his words stay unseen.
  vtTry: () => { UI.test = null; UI.testTry = true; location.hash = '#/test'; },
  retest: () => { UI.test = null; setNow({ placement_date: addDays(today(), -LEVEL_EVERY) }, 'Проверка уровня открыта'); },
  pset: el => {
    const k = el.dataset.k, v = Math.round(Math.min(Number(el.dataset.max), Math.max(Number(el.dataset.min), num(S()[k], 0) + Number(el.dataset.d))) * 10) / 10;
    setNow({ [k]: v });
  },
  adjust: el => parentCall({ op: 'adjust', mins: Number(el.dataset.m), note: 'поправка' }, 'Баланс изменён'),
  connect: async () => {
    let api = $('#cfgApi').value.trim(), key = ($('#cfgKey') ? $('#cfgKey').value : '').trim();
    // The whole invitation link can be pasted into the first field.
    const m = api.match(/[?&]api=([^&#\s]+).*[?&]key=([^&#\s]+)/);
    if (m) { api = decodeURIComponent(m[1]); key = decodeURIComponent(m[2]); }
    store.set('cfg', { api, key });
    localStorage.removeItem(NS + 'cache');
    D = null; UI.parentOk = false;
    toast(api ? 'Подключаю…' : 'Отключено');
    location.hash = '#/home';
    await load();
  },
  update: () => hardReload(),
  copyLink: async () => {
    const c = cfg();
    const link = location.origin + location.pathname + '#/connect?api=' + encodeURIComponent(c.api) + '&key=' + encodeURIComponent(c.key);
    try { await navigator.clipboard.writeText(link); toast('Ссылка скопирована'); } catch (e) { prompt('Ссылка:', link); }
  },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACTS[el.dataset.act];
  if (!fn) return;
  e.preventDefault();
  fn(el, e);
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'askInput') ACTS.askSend();
  if (e.target.id === 'askBook') ACTS.askBook(document.querySelector('[data-act=askBook]'));
});
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
// The page slider in «Главы» (leafing through): moves straight to that page.
document.addEventListener('input', e => {
  if (e.target.id !== 'tocRange' || !UI.r) return;
  UI.r.page = Math.max(0, Math.min(UI.r.pages - 1, Number(e.target.value) - 1));
  const t = $('#tocPg'); if (t) t.textContent = UI.r.page + 1;
  showPage();
});

// ---------------------------------------------------------- Мастерская ---
/* One weekly text, in steps: pick a gift → 1 passage + three typed answers → 2 words and plan → 3 draft →
   4 hints (he fixes) → 5 corrections with answers (he fixes) → clean copy, paid once. Every version of
   the text and all the feedback stay in his Texts row (column data, JSON), for his parents. */
const W_STEP_NO = [0, 1, 2, 3, 4, 4, 5]; // internal step → «Шаг N из 5»
function wTasks() { return EN() || typeof WRITE_TASKS === 'undefined' ? [] : WRITE_TASKS; }
// A parent can have a text started afresh: its row stays (task '<id>:reset', status 'reset') for the parents to look at.
function wTask(id) { id = String(id || '').split(':')[0]; return wTasks().find(t => t.id === id); }
/** The task he is on now: one he has started, else the first open one he has not written yet (hidden ones: not yet). */
function wNextTask() {
  const ts = wTasks().filter(t => !t.hidden || UI.wPreview);
  return ts.find(t => wCurrent(t)) || ts.find(t => wOpen(t) && !wRows().some(r => r.task === t.id && r.status === 'done')) || null;
}
// A task written in parts has 3 steps (questions, parts, spelling) and is done at step 4; the older kind has 5 (done at 6).
const wSteps = t => t && t.parts ? 3 : 5;
const wDoneStep = t => t && t.parts ? 4 : 6;
const wStepNo = (t, s) => t && t.parts ? s : W_STEP_NO[s];
function wOpen(t) { const p = progressOf(t.book); return !!p && (p.status === 'done' || num(p.chapters_passed, 0) >= t.after); }
function wRows() { return (D.texts || []).slice().sort((a, b) => String(a.started).localeCompare(String(b.started))); }
function wData(row) { try { return JSON.parse(row && row.data || '{}'); } catch (e) { return {}; } }
function wRow(id) { return (D.texts || []).find(r => r.id === id); }
function wNow() { const d = new Date(); return today() + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function wCount(s) { return String(s || '').split(/\s+/).filter(w => /[а-яёa-z0-9]/i.test(w)).length; }
/** Did he use this word or phrase? Any ending counts, and so does a misspelling: each longer word of the phrase
 *  matches a word of his whose start is within 1 letter (2 for long stems) of the phrase word's stem. */
function wUsed(text, phrase) {
  const toks = String(text || '').toLowerCase().replace(/ё/g, 'е').match(/[а-яa-z]+/g) || [];
  return String(phrase).toLowerCase().replace(/ё/g, 'е').replace(/[«»"]/g, '').split(/[\s,]+/).filter(Boolean).every(w => {
    if (w.length <= 3) return toks.indexOf(w) > -1;
    const stem = w.length > 5 ? w.slice(0, -2) : w.slice(0, -1), tol = stem.length >= 6 ? 2 : 1;
    return toks.some(x => x.indexOf(stem) === 0 || (x.length >= stem.length - 1 && wLev(x.slice(0, stem.length), stem) <= tol));
  });
}
function wLev(a, b) {
  const m = a.length, n = b.length, row = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { let prev = row[0]; row[0] = i; for (let j = 1; j <= n; j++) { const tmp = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = tmp; } }
  return row[n];
}
function wReward(t) { return t && t.reward ? t.reward : num(S().write_reward, 30); } // a task can pay more than the usual
function wCurrent(t) { return wRows().find(r => r.task === t.id && r.status !== 'done'); }
function wRowRecord(row, d, step, status) {
  return { id: row.id, task: row.task, book_id: row.book_id, started: row.started, updated: wNow(), step, status: status || 'writing',
    words: wCount(d.final || d.text || ''), data: JSON.stringify(d) };
}
/** Saves the text: to the Sheet (step changes), or only on this device while he types. */
function wSave(row, d, step, status, ops) {
  save([{ t: 'Texts', rows: [wRowRecord(row, d, step, status)] }].concat(ops || []));
}
function wLocal(row, d) {
  const i = (D.texts || []).findIndex(r => r.id === row.id);
  if (i > -1) { D.texts[i] = Object.assign({}, D.texts[i], { data: JSON.stringify(d), localAt: Date.now() }); saveCache(); }
  // Backed up to the Sheet too, at most every 20 seconds while he types.
  if (Date.now() - (UI.wSentAt || 0) > 20000) wBackup();
}
/** Sends what is on this device for his current text to the Sheet (same step, same status). */
function wBackup() {
  const { t, row, d } = wGet();
  if (!row || row.status === 'done') return;
  wKeepScreen(t, row, d);
  if (!row.localAt && JSON.stringify(d) === row.data) return; // nothing new on this device
  UI.wSentAt = Date.now();
  save([{ t: 'Texts', rows: [wRowRecord(row, d, num(row.step, 1), row.status)] }]);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && D && route().name === 'write') wBackup(); });
/** On opening the app: rows this device changed after the Sheet last saw them keep this device's version. */
function wKeepLocal(fresh) {
  const loc = (D && D.texts) || [], keep = [];
  (fresh.texts || []).forEach((r, i) => {
    const l = loc.find(x => x.id === r.id);
    if (!l || l.data === r.data || String(r.status) === 'done') return;
    const srv = Date.parse(String(r.updated)) || 0;
    // Versions before 59 kept typing on the device without a time: keep the device's text if it is longer.
    if (!l.localAt) { if (String(wData(l).text || '').length <= String(wData(r).text || '').length) return; }
    else if (l.localAt <= srv) return;
    fresh.texts[i] = Object.assign({}, r, { data: l.data, localAt: l.localAt });
    keep.push(wRowRecord(r, wData(l), num(r.step, 1), r.status));
  });
  return keep;
}
/** What is on the screen goes into his text's data: the current part (parts tasks), or the whole text; title; plan. */
function wKeepScreen(t, row, d) {
  const tx = $('#wtext'), ti = $('#wtitle');
  if (tx) { if (t && t.parts && num(row.step, 1) === 2) wPart(d).text = tx.value; else d.text = tx.value; }
  if (ti) d.title = ti.value.trim();
  if ($('#wp1')) wKeepPlan(d);
}
function wPart(d) { d.parts = d.parts || []; const i = num(d.pi, 0); return d.parts[i] = d.parts[i] || { text: '', first: '', notes: null, resp: [] }; }
function wCtx(t, d) {
  const g = t.gifts[d.gift] || [], b = BOOKS[t.book] || {};
  return { title: t.title, intro: t.intro, trick: t.trick, gift: g[0] || '', cond: g[1] || '', giftLabel: t.giftLabel || '', world: t.world || '',
    book: b.title ? '«' + b.title + '» (' + (authorOf(b).name || '') + ')' : '' };
}
async function wAsk(t, d, op, input) {
  try { return await api('write', { op, task: wCtx(t, d), input }, 60000); }
  catch (e) {
    toast(/AI_BUSY|TIMEOUT/.test(e.message) ? 'Проверка сейчас занята. Можно идти дальше — родители посмотрят сами.'
      : /fetch|network|load/i.test(e.message) ? 'Нет связи. Попробуй ещё раз, когда будет интернет.' : 'Проверка не получилась. Можно идти дальше.', true);
    return null;
  }
}
function wBusy(on) { UI.wBusy = on; document.querySelectorAll('[data-wbusy]').forEach(b => { b.disabled = on; if (on) b.dataset.label = b.textContent, b.textContent = 'Проверяю…'; else if (b.dataset.label) b.textContent = b.dataset.label; }); }
/** Marks the given fragments in a text (underlined, red). */
function wMark(text, frags, cls) {
  let html = esc(text);
  (frags || []).filter(Boolean).forEach(f => { const e = esc(f); const i = html.indexOf(e); if (i > -1) html = html.slice(0, i) + `<u class="${cls || 'wbad'}">${e}</u>` + html.slice(i + e.length); });
  return html.replace(/\n/g, '<br>');
}
const wParas = s => String(s || '').split(/\n+/).map(p => p.trim()).filter(Boolean);

function writeTile() {
  const t = wNextTask(), done = wRows().filter(r => r.status === 'done');
  if (!t && !done.length) return '';
  const cur = t && wCurrent(t), fresh = !!t && !cur;
  const line = cur ? (num(cur.step, 1) === 0 ? 'Выбор · продолжить' : 'Шаг ' + wStepNo(t, num(cur.step, 1)) + ' из ' + wSteps(t) + ' · продолжить') : fresh ? 'Новое задание: «' + t.title + '» · +' + coins(wReward(t)) : 'Мои тексты: ' + done.length;
  return `<a class="tile ${fresh ? 'dark' : 'light'} row" href="#/write" style="gap:14px;flex-direction:row;align-items:center"><span style="font-size:28px">✍️</span>
    <div class="grow"><div class="t">Мастерская</div><div class="small" style="${fresh ? 'color:var(--dark-muted)' : ''}">${esc(line)}</div></div><span class="pill">›</span></a>`;
}

VIEWS.write = r => {
  const nt = wNextTask(), row = r.a ? wRow(r.a) : nt && wCurrent(nt);
  const t = row ? wTask(row.task) : nt;
  if (!wTasks().length || (row && !t)) { location.hash = '#/home'; return null; }
  const done = wRows().filter(x => x.status === 'done');
  const head = (step) => `<header class="head">${backBtn('home')}<h1>Мастерская</h1>${step ? `<span class="pill">Шаг ${step} из ${wSteps(t)}</span>` : ''}</header>`;
  const mine = done.length ? `<section class="stack" style="gap:8px;margin-top:8px"><h2 style="margin:0">Мои тексты</h2>${done.map((x, i) => {
    const xd = wData(x); return `<a class="card row" href="#/write/${x.id}" style="gap:12px"><b>№${i + 1}</b><div class="grow"><b>${esc(xd.title || (wTask(x.task) || {}).title || '')}</b><div class="small muted">${esc((BOOKS[x.book_id] || {}).short || '')} · ${dateRu(x.updated)} · ${num(x.words, 0)} слов</div></div><span class="pill">›</span></a>`; }).join('')}</section>` : '';

  if (!row) {
    if (!t) return `<div class="page">${head()}<section class="card">Новое задание откроется, когда дочитаешь следующую книгу.</section>${mine}</div>`;
    return `<div class="page">${head()}
      <section class="stack"><span class="small muted">«${esc((BOOKS[t.book] || {}).short || '')}» · ${esc(t.form)}</span><h2 style="margin:0">${esc(t.title)}</h2><div>${esc(t.intro)}</div></section>
      <div class="wgifts">${t.gifts.map((g, i) => `<button class="card stack wgift" data-act="wGift" data-i="${i}"><b>${esc(g[0])}</b>${g[1] ? `<span class="small muted">${esc(t.giftLabel || 'Условие')}: ${esc(g[1])}</span>` : ''}</button>`).join('')}</div>
      <div class="small muted">За готовый текст — +${coins(wReward(t))}. ${t.parts ? 'Пишешь по частям: можно за один раз или в разные дни.' : 'Около часа работы; все шаги можно сделать за один раз или в разные дни.'}</div>${mine}</div>`;
  }
  const d = wData(row), step = num(row.step, 1), g = t.gifts[d.gift] || ['', ''];
  // Back one step (everything he wrote stays) and «start again» (the old attempt stays for his parents, as 'reset').
  const W_BACK = t.parts ? { 1: 'другое место', 3: 'последняя часть' } : { 1: 'другой подарок', 2: 'вопросы', 3: 'слова и план', 4: 'черновик', 5: 'абзацы' };
  const nav = `<div class="row wrap" style="gap:10px;margin-top:4px"><button class="btn ghost small" data-act="wStep" data-s="${step - 1}" style="width:auto">‹ Назад: ${W_BACK[step]}</button>
    <span class="grow"></span><button class="btn ghost small" data-act="wRestart" style="width:auto">Начать заново</button></div>`;
  if (row.status !== 'done' && step === 0) {
    return `<div class="page">${head()}
      <section class="stack"><h2 style="margin:0">${esc(t.title)}</h2><div class="muted">${t.parts ? 'Можно выбрать другое место. Всё, что написано, останется.' : 'Можно выбрать другой подарок. Ответы и план останутся — их можно поправить.'}</div></section>
      <div class="wgifts">${t.gifts.map((x, i) => `<button class="card stack wgift" data-act="wGift" data-i="${i}" ${i === d.gift ? 'style="border-color:var(--amber);border-width:2px"' : ''}><b>${esc(x[0])}${i === d.gift ? ' · сейчас' : ''}</b>${x[1] ? `<span class="small muted">${esc(t.giftLabel || 'Условие')}: ${esc(x[1])}</span>` : ''}</button>`).join('')}</div>
      <div class="row"><span class="grow"></span><button class="btn ghost small" data-act="wRestart" style="width:auto">Начать заново</button></div></div>`;
  }
  const giftLine = `<div class="wgiftline"><b>${esc(g[0])}</b>${g[1] ? ` · <span class="muted">${esc((t.giftLabel || 'условие').toLowerCase())}: ${esc(g[1])}</span>` : ''}</div>`;

  if (row.status === 'done' || step >= wDoneStep(t)) {
    const n = done.findIndex(x => x.id === row.id) + 1;
    // The first draft, exactly as he typed it, is kept and can be shown instead of the edited text.
    const first = ((d.versions || []).find(v => v.k === 'draft') || {}).text || '';
    const two = first && first.trim() !== String(d.final || '').trim(), raw = two && UI.wView === 'draft';
    const dn = (D.drills || []).filter(x => x.text_id === row.id).length;
    return `<div class="page">${head()}
      ${two ? `<div class="wtabs"><button class="${raw ? '' : 'on'}" data-act="wView" data-v="final">После правки</button><button class="${raw ? 'on' : ''}" data-act="wView" data-v="draft">Как написал</button></div>` : ''}
      <article class="wpage"><div class="small" style="color:var(--amber-ink)">Мои тексты · №${n || 1} · «${esc((BOOKS[row.book_id] || {}).short || '')}» · ${dateRu(row.updated)}</div>
        <h2>${esc(d.title || g[0])}</h2>${wParas(raw ? first : d.final).map(p => `<p>${esc(p)}</p>`).join('')}</article>
      <div class="row wrap" style="gap:10px"><button class="btn ghost" data-act="wShare" data-id="${row.id}" style="width:auto">Поделиться ссылкой</button>
        ${dn ? `<a class="btn ghost" href="#/wfix/${row.id}" style="width:auto">Разбор ошибок · ${dn}</a>` : ''}</div>
      ${d.paid ? `<div class="small muted">+${coins(d.paid)} · приём «${esc(t.trick)}» — в коллекции.</div>` : ''}${mine}</div>`;
  }

  if (step === 1) {
    const qs = t.questions.map((q, i) => `<div class="stack" style="gap:6px"><b>${i + 1}. ${esc(q.q)}</b>
      ${d.ok && d.ok[i] ? `<div class="wans ok">${esc(d.ans[i])}<span class="pill green">${q.key ? 'Верно' : 'Принято'}</span></div><button class="chip" data-act="wRedoAns" data-i="${i}" style="align-self:flex-start">Изменить ответ</button>${d.shown && d.shown[i] ? `<div class="small muted">Ответ: ${esc(q.key)}</div>` : ''}`
        : `<textarea class="field" id="wa${i}" rows="2" autocapitalize="sentences" autocorrect="off" spellcheck="false" placeholder="1–2 предложения">${esc((d.ans || [])[i] || '')}</textarea>${d.hint && d.hint[i] ? `<div class="whint">${esc(d.hint[i])}</div>` : ''}`}</div>`).join('');
    const all = (d.ok || []).filter(Boolean).length === t.questions.length;
    return `<div class="page">${head(1)}${giftLine}
      <section class="stack"><h2 style="margin:0">Как это сделал автор?</h2><div class="muted">Приём недели — <b>${esc(t.trick)}</b>. Прочитай отрывок и ответь на вопросы своими словами.</div></section>
      <blockquote class="wquote">${t.passage.map(p => `<p>${esc(p)}</p>`).join('')}<div class="small muted">${esc(t.src)}</div></blockquote>
      ${qs}
      ${all ? `<button class="btn" data-act="wStep" data-s="2">${t.parts ? 'Дальше: пишем по частям' : 'Дальше: слова и план'} ›</button>` : `<button class="btn" data-act="wAns" data-wbusy>Проверить</button>`}${nav}</div>`;
  }

  if (t.parts) return wPartsView(t, row, d, step, head, nav, giftLine);

  if (step === 2) {
    const sel = d.words || [];
    const boxes = t.plan.map((p, i) => {
      if (p.from === 'gift') return `<div class="wbox"><div class="small muted">${esc(p.t)}</div><b>${esc(g[0])}: ${esc(g[1])}</b></div>`;
      const ideas = (UI.wIdeas && UI.wIdeas.i === i) ? UI.wIdeas.list : null;
      return `<div class="wbox stack" style="gap:6px"><div class="row"><div class="small muted grow">${esc(p.t)}${p.from === 'a3' ? ' · из ответа 3' : ''}</div><button class="chip" data-act="wIdeas" data-i="${i}" data-wbusy>Подскажи</button></div>
        <b style="font-size:15px">${esc(p.q)}</b><textarea class="field wpin" id="wp${i}" rows="2" placeholder="несколько слов или предложений" autocapitalize="sentences" autocorrect="off" spellcheck="false">${esc((d.plan || [])[i] || '')}</textarea>
        ${ideas ? `<div class="row wrap" style="gap:6px">${ideas.map(x => `<button class="chip" data-act="wIdea" data-i="${i}" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}
        <div class="tiny muted">В книге: ${esc(p.book)}</div></div>`;
    }).join('');
    return `<div class="page">${head(2)}${giftLine}
      <section class="stack"><h2 style="margin:0">Мои слова</h2><div class="muted">Можешь выбрать до восьми слов и оборотов из книги и попробовать вставить их в текст. Это не обязательно.</div>
        <div class="row wrap" style="gap:8px">${t.words.map(w => `<button class="chip ${sel.indexOf(w) > -1 ? 'on' : ''}" data-act="wWord" data-w="${esc(w)}">${esc(w)}</button>`).join('')}</div>
        <div class="small muted">Выбрано ${sel.length} из ${t.words.length}</div></section>
      <section class="stack"><h2 style="margin:0">План</h2><div class="muted">Как в книге: подарок с условием, чудо, соблазн, конец. В каждом пункте — несколько слов.</div>
        <div class="wplan one">${boxes}</div>${d.planQ ? `<div class="whint"><div class="tiny muted">Вопрос к плану — это не ошибка</div>${esc(d.planQ)}<div class="small muted" style="margin-top:6px">Если хочешь, допиши что-нибудь в план. Или сразу жми «Дальше» — план уже годится.</div></div>` : ''}</section>
      <button class="btn" data-act="wPlan" data-wbusy>${d.planQ ? 'Дальше: черновик ›' : 'Проверить план'}</button>${nav}</div>`;
  }

  if (step === 3) {
    const text = d.text || '', n = wCount(text);
    return `<div class="page">${head(3)}${giftLine}
      <section class="stack"><h2 style="margin:0">Черновик</h2><div class="muted">Просто пиши. Ошибки — потом. Цель — ${t.target[0]}–${t.target[1]} слов.</div></section>
      <div class="wplan small">${t.plan.map((p, i) => `<div class="wbox"><div class="tiny muted">${esc(p.t)}</div>${esc(i === 0 ? g[0] + ': ' + g[1] : (d.plan || [])[i] || '')}</div>`).join('')}</div>
      <div class="row wrap" id="wchips" style="gap:6px">${wChips(t, d, text)}</div>
      <textarea class="field wtext" id="wtext" rows="16" autocapitalize="sentences" autocorrect="off" autocomplete="off" spellcheck="false" placeholder="Король подумал и дал Алёше другой подарок…">${esc(text)}</textarea>
      <div class="row"><span class="pill ${n >= t.target[0] ? 'green' : ''}" id="wcount">${n} ${plural(n, 'слово', 'слова', 'слов')} · цель ${t.target[0]}–${t.target[1]}</span><span class="grow"></span>
        <button class="btn" data-act="wDraft" data-wbusy>Готово — на проверку</button></div>${nav}</div>`;
  }

  // While he writes, no iPad help. Step 4: only sentences and paragraphs. Once the text is written (step 5 here, step 3 of a task in parts), the iPad's spell checker and autocorrect are on (a parent's choice); the notes are what it cannot see.
  // The text is on the screen once; a note, tapped, selects its place in the text.
  const editor = (side, spell, btns) => `<div class="wedit"><aside class="wside stack">${side}</aside><div class="wmain stack" style="gap:10px">
      ${step === 5 ? `<input class="field" id="wtitle" value="${esc(d.title || g[0])}" placeholder="Название">` : ''}
      <textarea class="field wtext wauto" id="wtext" rows="16" autocapitalize="sentences" autocorrect="${spell === 'true' ? 'on' : 'off'}" autocomplete="off" spellcheck="${spell}">${esc(d.text || d.draft || '')}</textarea>
      <div class="row"><span class="pill" id="wcount">${wCount(d.text || d.draft)} слов</span><span class="grow"></span>${btns}</div>${nav}</div></div>`;
  const note = (type, quote, text) => `<button class="wnote ${wHas(d.text || d.draft, quote) ? '' : 'gone'}" data-act="wGo" data-q="${esc(quote)}"><div class="tiny muted">${esc(type)}</div>«${esc(quote)}» — ${esc(text)}</button>`;

  if (step === 4) {
    const r = d.r1s || {}, spots = r.spots || [];
    return `<div class="page">${head(4)}${giftLine}
      <section class="stack"><h2 style="margin:0">Абзацы и точки</h2><div class="muted">Пока только это: раздели текст на предложения и абзацы. Ошибки в словах — на следующем шаге.</div></section>
      ${editor(`${r.error ? '<div class="whint">Проверка сейчас не получилась. Перечитай текст сам: где кончается мысль — точка, где новое место или время — новый абзац.</div>' : ''}
        ${spots.length ? '<div class="small muted">Нажми на заметку — покажу это место в тексте.</div>' + spots.map(x => note(x.kind === 'абзац' ? 'Новый абзац' : 'Точка', x.quote, x.note)).join('') : r.error ? '' : '<div class="wfb good">Текст уже хорошо разделён.</div>'}
        <div class="small muted">Новый абзац — нажми «ввод» (Enter) перед первым словом.</div>`,
        'false', `<button class="btn" data-act="wStruct" data-wbusy>Дальше: правка ›</button>`)}</div>`;
  }

  // step 5
  const rn = d.r2n || {}, notes = rn.notes || [];
  return `<div class="page">${head(5)}${giftLine}
    <section class="stack"><h2 style="margin:0">Правка</h2><div class="muted">Красным подчёркнуты слова с ошибками: нажми на слово — iPad предложит, как правильно. Заметки — то, чего проверка не видит.</div></section>
    ${editor(`${rn.error ? '<div class="whint">Проверка сейчас не получилась. Исправь, что подчёркнуто, и перечитай текст.</div>' : ''}
      ${rn.strength ? `<div class="wfb good"><div class="tiny muted">Получилось</div>${esc(rn.strength)}</div>` : ''}
      ${notes.map(x => note(x.type, x.quote, x.note)).join('')}
      ${rn.question ? `<div class="wfb ask"><div class="tiny muted">Вопрос</div>${esc(rn.question)}</div>` : ''}
      <div class="small muted">Править всё не обязательно. Что останется — потренируем потом в «Моих ошибках».</div>`,
      'true', `<button class="btn amber" data-act="wFinal">Готово · +${coins(wReward(t))}</button>`)}</div>`;
};
const wHas = (text, q) => !q || String(text || '').indexOf(q) > -1;
/* A task written in parts. Step 2: one part at a time: its question, Chekhov's own example, a few words from the book
   (lit when used), then an editor's notes on story and style only, beside the text; he answers each note (fixed / keep)
   before the next part. Step 3: the whole text, with misspelt words underlined and no suggestions. */
function wPartsView(t, row, d, step, head, nav, giftLine) {
  const goal = `<div class="wgoal"><span class="tiny muted">Цель</span>${esc(t.goal || t.trick)}</div>`;
  if (step === 2) {
    const N = t.parts.length, pi = Math.min(num(d.pi, 0), N - 1), P = t.parts[pi], cur = (d.parts || [])[pi] || {};
    const text = cur.text || '', n = wCount(text), notes = cur.notes, resp = cur.resp || [];
    const before = (d.parts || []).slice(0, pi).map(x => x && x.text).filter(Boolean);
    const left = notes ? notes.filter((x, j) => wHas(text, x.quote) && !resp[j]).length : 0;
    const back = `<div class="row wrap" style="gap:10px;margin-top:4px"><button class="btn ghost small" data-act="${pi ? 'wPartGo' : 'wStep'}" data-s="${pi ? pi - 1 : 1}" style="width:auto">‹ Назад: ${pi ? 'часть ' + pi : 'вопросы'}</button>
      <span class="grow"></span><button class="btn ghost small" data-act="wRestart" style="width:auto">Начать заново</button></div>`;
    const noteHtml = !notes ? '' : (cur.error ? '<div class="whint">Редактор сейчас не ответил. Перечитай часть сам и иди дальше.</div>' : '')
      + (cur.strength ? `<div class="wfb good"><div class="tiny muted">Получилось</div>${esc(cur.strength)}</div>` : '')
      + notes.map((x, j) => { const gone = !wHas(text, x.quote), r = resp[j] || (gone ? 'fixed' : '');
        return `<div class="wnote2 stack" style="gap:6px"><button class="wnote ${gone ? 'gone' : ''}" data-act="wGo" data-q="${esc(x.quote)}"><div class="tiny muted">${esc(x.type)}</div>«${esc(x.quote)}» — ${esc(x.note)}</button>
          <div class="row" style="gap:6px">${r ? `<span class="pill ${r === 'keep' ? '' : 'green'}">${r === 'keep' ? 'Оставлю так' : 'Исправил'}</span>${gone ? '' : `<button class="chip" data-act="wResp" data-j="${j}" data-v="">изменить</button>`}`
            : `<button class="chip" data-act="wResp" data-j="${j}" data-v="fixed">Исправил</button><button class="chip" data-act="wResp" data-j="${j}" data-v="keep">Оставлю так</button>`}</div></div>`; }).join('')
      + (notes.length ? '<div class="small muted">Нажми на заметку — покажу это место в тексте.</div>' : '');
    const btn = !notes ? `<button class="btn" data-act="wPart" data-wbusy>Готово — что скажет редактор?</button>`
      : `<button class="btn" data-act="wPartNext" id="wnext" data-wbusy ${left ? 'disabled' : ''}>${pi < N - 1 ? 'Дальше: часть ' + (pi + 2) : 'Дальше: проверка слов'} ›</button>`;
    const main = `<div class="stack" style="gap:10px">
        <div class="wtask stack" style="gap:8px"><b>${esc(P.q)}</b><div class="wex"><span class="tiny muted">Как у Чехова</span>${esc(P.ex)}</div>${P.talk ? `<details class="wtalk"><summary>Застрял? Обсуди с мамой</summary><ul>${P.talk.map(x => '<li>' + esc(x) + '</li>').join('')}</ul></details>` : ''}
          ${(P.words || []).length ? `<div class="row wrap" style="gap:6px;align-items:center"><span class="tiny muted">Слова из книги, если пригодятся:</span><span class="row wrap" id="wchips" style="gap:6px">${wPartChips(P, text)}</span></div>` : ''}</div>
        <textarea class="field wtext wauto" id="wtext" rows="7" autocapitalize="sentences" autocorrect="off" autocomplete="off" spellcheck="false" placeholder="${esc(P.t)}…">${esc(text)}</textarea>
        <div class="row wrap" style="gap:10px"><span class="pill ${n >= P.target[0] ? 'green' : ''}" id="wcount">${n} ${plural(n, 'слово', 'слова', 'слов')} · цель ${P.target[0]}–${P.target[1]}</span><span class="grow"></span>${btn}</div>
        ${notes && left ? '<div class="small muted">Ответь на каждую заметку: исправь или нажми «Оставлю так».</div>' : ''}</div>`;
    return `<div class="page">${head(2)}${giftLine}${goal}
      <section class="stack" style="gap:4px"><span class="small muted">Часть ${pi + 1} из ${N}</span><h2 style="margin:0">${esc(P.t)}</h2></section>
      ${before.length ? `<details class="wbefore"><summary class="small muted">Что уже написано (${before.length} ${plural(before.length, 'часть', 'части', 'частей')})</summary>${before.map(x => `<p>${esc(x)}</p>`).join('')}</details>` : ''}
      ${notes ? `<div class="wedit"><aside class="wside stack">${noteHtml}</aside><div class="wmain stack">${main}</div></div>` : main}
      ${back}</div>`;
  }
  const sp = d.sp || {}, gr = sp.grammar || [];
  return `<div class="page">${head(3)}${giftLine}
    <section class="stack"><h2 style="margin:0">Проверка слов</h2><div class="muted">Красным подчёркнуты слова с ошибками. Подсказок нет: подумай, как правильно, и исправь сам. Синим — что-то не так в этом месте; заметки справа.</div></section>
    <div class="wedit"><aside class="wside stack">${sp.error ? '<div class="whint stack" style="gap:8px">Проверка сейчас не получилась. Попробуй ещё раз — или перечитай текст сам.<button class="chip" data-act="wRespell" data-wbusy style="align-self:flex-start">Проверить ещё раз</button></div>' : ''}
      <div class="wfb"><span id="wspleft">${wSpellLeft(d.text, sp)}</span></div>
      ${gr.map(x => `<button class="wnote ${wHas(d.text, x.quote) ? '' : 'gone'}" data-act="wGo" data-q="${esc(x.quote)}"><div class="tiny muted">${esc(x.type)}</div>«${esc(x.quote)}» — ${esc(x.note || '')}</button>`).join('')}
      <div class="small muted">Исправлять всё не обязательно. Что останется — потренируем в «Моих ошибках».</div></aside>
    <div class="wmain stack" style="gap:10px"><input class="field" id="wtitle" value="${esc(d.title || '')}" placeholder="Название рассказа">
      <div class="wov"><div class="wback" id="wback" aria-hidden="true">${wSpellHtml(d.text, sp)}</div><textarea class="field wtext wauto" id="wtext" rows="16" autocapitalize="sentences" autocorrect="on" autocomplete="off" spellcheck="true">${esc(d.text || '')}</textarea></div>
      <div class="row"><span class="pill" id="wcount">${wCount(d.text)} слов</span><span class="grow"></span><button class="btn amber" data-act="wFinal">Готово · +${coins(wReward(t))}</button></div>${nav}</div></div></div>`;
}
/** The marks layer must wrap exactly like the textarea: it takes the textarea's real type and box. */
function wSyncBack() {
  const b = $('#wback'), ta = $('#wtext'); if (!b || !ta) return;
  const cs = getComputedStyle(ta);
  ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing', 'textIndent', 'fontFeatureSettings', 'fontKerning',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing'].forEach(k => { b.style[k] = cs[k]; });
  b.style.borderStyle = 'solid'; b.style.borderColor = 'transparent';
  b.style.width = ta.offsetWidth + 'px'; b.style.height = ta.offsetHeight + 'px'; b.style.right = 'auto'; b.style.bottom = 'auto';
}
/** The spelling check: misspelt words (only the words; the corrections the AI writes are dropped) and other problems. */
async function wSpell(t, d) {
  const text = String(d.text || '');
  wBusy(true);
  const res = await wAsk(t, d, 'spell', { text, words: [...new Set(text.match(W_WORD) || [])] });
  wBusy(false);
  if (res) {
    const toks = new Set((text.match(W_WORD) || []).map(x => x.toLowerCase()));
    res.spell = [...new Set((Array.isArray(res.spell) ? res.spell : []).map(x => String(x && typeof x === 'object' ? x.w || '' : x)).filter(w => w && toks.has(w.toLowerCase())))];
    res.grammar = (Array.isArray(res.grammar) ? res.grammar : []).filter(x => x && x.quote && text.indexOf(x.quote) > -1).slice(0, 5);
  }
  d.sp = res || { error: true };
}
function wPartChips(P, text) { return (P.words || []).map(w => `<span class="chip ${wUsed(text, w) ? 'used' : ''}">${esc(w)}</span>`).join(''); }
const W_WORD = /[А-Яа-яЁё]+(?:-[А-Яа-яЁё]+)*/g;
/** Where his mistakes are, for the layer under the text: 'sp' a misspelt word (by the word, so it goes once he changes it), 'gr' another problem. */
function wSpellRanges(text, sp) {
  text = String(text || ''); const R = [];
  ((sp && sp.grammar) || []).forEach(x => { const i = x && x.quote ? text.indexOf(x.quote) : -1; if (i > -1) R.push([i, i + x.quote.length, 'gr']); });
  const bad = new Set(((sp && sp.spell) || []).map(w => String(w).toLowerCase()));
  let m; W_WORD.lastIndex = 0;
  while ((m = W_WORD.exec(text))) { const a = m.index, b = a + m[0].length; if (bad.has(m[0].toLowerCase()) && !R.some(r => a < r[1] && b > r[0])) R.push([a, b, 'sp']); }
  return R.sort((x, y) => x[0] - y[0]);
}
function wSpellHtml(text, sp) {
  text = String(text || ''); let out = '', at = 0;
  wSpellRanges(text, sp).forEach(([a, b, k]) => { if (a < at) return; out += esc(text.slice(at, a)) + `<mark class="${k}">${esc(text.slice(a, b))}</mark>`; at = b; });
  return out + esc(text.slice(at)) + '\n ';
}
function wSpellLeft(text, sp) {
  const n = wSpellRanges(text, sp).filter(r => r[2] === 'sp').length;
  return n ? 'Подчёркнуто красным: ' + n : ((sp && sp.spell) || []).length ? 'Красных слов больше нет.' : 'Ошибок в словах не нашлось.';
}
function wChips(t, d, text) {
  return (d.words || []).map(w => `<span class="chip ${wUsed(text, w) ? 'used' : ''}">${esc(w)}</span>`).join('');
}
function wGrow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; }
document.addEventListener('input', e => {
  if (e.target.classList && e.target.classList.contains('wpin')) {
    wGrow(e.target);
    clearTimeout(UI.wPTimer);
    UI.wPTimer = setTimeout(() => { const { row, d } = wGet(); if (row && num(row.step, 1) === 2) { wKeepPlan(d); wLocal(row, d); } }, 600);
    return;
  }
  if (e.target.id !== 'wtext') return;
  const { t, row, d } = wGet();
  if (!t || !row) return;
  const text = e.target.value, n = wCount(text), step = num(row.step, 1);
  const P = t.parts && step === 2 ? t.parts[Math.min(num(d.pi, 0), t.parts.length - 1)] : null;
  const tg = P ? P.target : !t.parts && step === 3 ? t.target : null;
  const c = $('#wcount');
  if (c) { c.textContent = n + ' ' + plural(n, 'слово', 'слова', 'слов') + (tg ? ' · цель ' + tg[0] + '–' + tg[1] : ''); c.classList.toggle('green', !!tg && n >= tg[0]); }
  document.querySelectorAll('.wnote').forEach(b => b.classList.toggle('gone', !wHas(text, b.dataset.q)));
  if (e.target.classList.contains('wauto')) wGrow(e.target);
  const ch = $('#wchips'); if (ch) ch.innerHTML = P ? wPartChips(P, text) : wChips(t, d, text);
  const bk = $('#wback'); if (bk) { bk.innerHTML = wSpellHtml(text, d.sp); wSyncBack(); const l = $('#wspleft'); if (l) l.textContent = wSpellLeft(text, d.sp); }
  if (P) { const cur = wPart(d), nx = $('#wnext'); if (nx && cur.notes) nx.disabled = cur.notes.some((x, j) => wHas(text, x.quote) && !(cur.resp || [])[j]); }
  clearTimeout(UI.wTimer);
  UI.wTimer = setTimeout(() => { const dd = wData(wRow(row.id) || row); if (P) wPart(dd).text = text; else dd.text = text; wLocal(row, dd); }, 600);
});
function wGet() { const t = wNextTask(), r = route(); const row = r.a ? wRow(r.a) : t && wCurrent(t); return row ? { t: wTask(row.task) || t, row, d: wData(row) } : { t }; }

Object.assign(ACTS, {
  wGift: el => {
    const t = wNextTask(); if (!t) return;
    const cur = wCurrent(t);
    if (cur) { // choosing again after «Назад»
      if (num(cur.step, 1) !== 0) return;
      const d = wData(cur); d.gift = Number(el.dataset.i);
      wSave(cur, d, 1); render(); window.scrollTo(0, 0); return;
    }
    const row = { id: rid(), task: t.id, book_id: t.book, started: wNow() };
    wSave(row, Object.assign({ gift: Number(el.dataset.i), ans: ['', '', ''], ok: [false, false, false], hint: ['', '', ''], tries: [0, 0, 0], shown: [false, false, false], words: [], plan: ['', '', '', ''], versions: [] },
      t.parts ? { parts: t.parts.map(() => ({ text: '', first: '', notes: null, resp: [] })), pi: 0 } : {}), 1);
    location.hash = '#/write'; render();
  },
  wStep: el => {
    const { t, row, d } = wGet(); if (!row) return;
    const s = Number(el.dataset.s);
    // Whatever is on the screen goes with him, back or forward.
    wKeepScreen(t, row, d);
    t.questions.forEach((q, i) => { const a = $('#wa' + i); if (a) d.ans[i] = a.value.trim(); });
    UI.wIdeas = null;
    if (!t.parts && s === 2 && d.plan && !d.plan[2]) d.plan[2] = d.ans[2] || '';
    // Back from spelling to the parts: the text goes back into its parts (one paragraph each), if it still splits that way.
    if (t.parts && s === 2 && num(row.step, 1) === 3) {
      const ps = String(d.text || '').split(/\n\s*\n/).map(x => x.trim()).filter(Boolean);
      if (ps.length === t.parts.length) ps.forEach((x, i) => { wPart(Object.assign(d, { pi: i })).text = x; });
      d.pi = t.parts.length - 1;
    }
    wSave(row, d, s); render(); window.scrollTo(0, 0);
  },
  wAns: async () => {
    const { t, row, d } = wGet(); if (!row || UI.wBusy) return;
    t.questions.forEach((q, i) => { const el = $('#wa' + i); if (el) d.ans[i] = el.value.trim(); });
    const todo = t.questions.map((q, i) => i).filter(i => !d.ok[i]);
    if (todo.some(i => !d.ans[i])) { toast('Ответь на все вопросы', true); wLocal(row, d); return; }
    wBusy(true);
    const res = await wAsk(t, d, 'answers', { passage: t.passage.join('\n'), questions: t.questions.map((q, i) => ({ q: q.q, key: q.key || '', a: d.ans[i] })) });
    wBusy(false);
    const a = res && res.a || [];
    d.checks = (d.checks || []).concat([{ at: wNow(), ans: d.ans.slice(), res: res ? a : 'error' }]);
    todo.forEach(i => {
      const x = a[i];
      if (!res || (x && x.ok)) { d.ok[i] = true; d.hint[i] = ''; return; }
      d.tries[i] = num(d.tries[i], 0) + 1;
      if (d.tries[i] >= 2) { d.ok[i] = true; d.hint[i] = ''; if (t.questions[i].key) d.shown[i] = true; }
      else d.hint[i] = (x && x.hint) || t.questions[i].look || 'Добавь ещё одно предложение.';
    });
    wSave(row, d, 1); render();
  },
  // His finished story as a link: a secret token in the row (data.share) opens story.html, read-only, for anyone
  // who has the link. The same link every time; a parent can turn it off (wUnshare), and a new one is made next time.
  wShare: async el => {
    const row = wRow(el.dataset.id); if (!row || row.status !== 'done') return;
    const d = wData(row), b = BOOKS[row.book_id] || {};
    if (!d.share) {
      const a = new Uint8Array(24); crypto.getRandomValues(a);
      d.share = Array.from(a, x => 'abcdefghijklmnopqrstuvwxyz0123456789'[x % 36]).join('');
      d.shareBook = b.title || b.short || '';
      save([{ t: 'Texts', rows: [Object.assign({}, row, { data: JSON.stringify(d) })] }]);
    }
    const c = cfg(), dep = (String(c.api || '').match(/\/s\/([^/]+)\/exec/) || [])[1] || 'demo';
    const url = location.origin + location.pathname.replace(/[^/]*$/, '') + 'story.html#' + dep + '.' + d.share;
    const title = d.title || 'Мой рассказ';
    if (navigator.share) { try { await navigator.share({ title, url }); } catch (e) { /* closed the share sheet */ } return; }
    try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована'); } catch (e) { prompt('Ссылка:', url); }
  },
  wUnshare: el => {
    const row = wRow(el.dataset.id); if (!row) return;
    const d = wData(row); delete d.share;
    save([{ t: 'Texts', rows: [Object.assign({}, row, { data: JSON.stringify(d) })] }]);
    toast('Ссылка больше не открывается'); render();
  },
  wRedoAns: el => {
    const { row, d } = wGet(); if (!row) return;
    const i = Number(el.dataset.i);
    d.ok[i] = false; d.shown[i] = false; d.hint[i] = ''; d.tries[i] = 0;
    wSave(row, d, 1); render();
  },
  wRestart: () => openSheet(`<h3>Начать заново?</h3><div class="muted">Начнёшь с выбора подарка, всё с чистого листа. То, что уже сделано, родители смогут посмотреть.</div>
      <div class="row" style="justify-content:flex-end;gap:10px"><button class="btn ghost" data-act="closeSheet">Отмена</button><button class="btn" data-act="wRestartOk">Начать заново</button></div>`, true),
  wRestartOk: () => {
    closeSheet();
    const { row, d } = wGet(); if (!row || row.status === 'done') return;
    save([{ t: 'Texts', rows: [Object.assign(wRowRecord(row, d, num(row.step, 1), 'reset'), { task: String(row.task).split(':')[0] + ':reset' })] }]);
    UI.wIdeas = null; location.hash = '#/write'; render(); window.scrollTo(0, 0);
  },
  wWord: el => {
    const { row, d } = wGet(); if (!row) return;
    const w = el.dataset.w, i = d.words.indexOf(w);
    wKeepPlan(d);
    if (i > -1) d.words.splice(i, 1); else if (d.words.length >= 8) { toast('Не больше восьми', true); return; } else d.words.push(w);
    wLocal(row, d); render();
  },
  wIdeas: async el => {
    const { t, row, d } = wGet(); if (!row || UI.wBusy) return;
    wKeepPlan(d); wLocal(row, d);
    const i = Number(el.dataset.i), p = t.plan[i];
    wBusy(true);
    const res = await wAsk(t, d, 'ideas', { point: p.t + ': ' + p.q, plan: t.plan.map((x, j) => x.t + ': ' + (j === 0 ? (t.gifts[d.gift] || []).join(' — ') : d.plan[j] || '')) });
    wBusy(false);
    if (res && res.ideas) { UI.wIdeas = { i, list: res.ideas.slice(0, 3) }; d.ideas = (d.ideas || []).concat([{ at: wNow(), i, list: UI.wIdeas.list }]); wLocal(row, d); }
    render();
  },
  wIdea: el => { const inp = $('#wp' + el.dataset.i); if (inp) inp.value = el.dataset.v; UI.wIdeas = null; const { row, d } = wGet(); if (row) { wKeepPlan(d); wLocal(row, d); } render(); },
  wPlan: async () => {
    const { t, row, d } = wGet(); if (!row || UI.wBusy) return;
    wKeepPlan(d);
    if (t.plan.some((p, i) => p.from !== 'gift' && !d.plan[i])) { toast('Заполни все пункты плана', true); wLocal(row, d); return; }
    if (d.planQ) { // he has seen the question: on he goes, with whatever he changed
      d.planChecks = (d.planChecks || []).concat([{ at: wNow(), plan: d.plan.slice(), res: 'after question' }]);
      d.planQ = ''; UI.wIdeas = null; wSave(row, d, 3); render(); window.scrollTo(0, 0); return;
    }
    wBusy(true);
    const res = await wAsk(t, d, 'plan', { plan: t.plan.map((p, i) => p.t + ': ' + (i === 0 ? (t.gifts[d.gift] || []).join(' — ') : d.plan[i])) });
    wBusy(false);
    d.planTries = num(d.planTries, 0) + 1;
    d.planChecks = (d.planChecks || []).concat([{ at: wNow(), plan: d.plan.slice(), res: res || 'error' }]);
    UI.wIdeas = null;
    if (res && !res.ok && d.planTries < 2) { d.planQ = res.q || ''; wSave(row, d, 2); render(); return; }
    d.planQ = '';
    wSave(row, d, 3); render(); window.scrollTo(0, 0);
  },
  wDraft: async () => {
    const { t, row, d } = wGet(); if (!row || UI.wBusy) return;
    const text = ($('#wtext') || {}).value || d.text || '';
    d.text = text;
    if (wCount(text) < t.minWords) { toast('Пока ' + wCount(text) + ' слов. Нужно хотя бы ' + t.minWords + ', цель — ' + t.target[0] + '–' + t.target[1] + '.', true); wLocal(row, d); return; }
    d.draft = text;
    d.versions.push({ k: 'draft', at: wNow(), text });
    wSave(row, d, 3);
    wBusy(true);
    const res = await wAsk(t, d, 'structure', { text });
    wBusy(false);
    d.r1s = res || { error: true };
    // Only places really in his text, and not where a sentence already ends.
    if (res && res.spots) res.spots = res.spots.filter(x => { const i = x && x.quote ? text.indexOf(x.quote) : -1; return i > -1 && !/^\s*[.!?…\n]/.test(text.slice(i + x.quote.length)) && !/[.!?…]\s*$/.test(x.quote); });
    wSave(row, d, 4); render(); window.scrollTo(0, 0);
  },
  wStruct: async () => {
    const { t, row, d } = wGet(); if (!row || UI.wBusy) return;
    const text = ($('#wtext') || {}).value || d.text || d.draft;
    d.text = text;
    d.versions.push({ k: 'struct', at: wNow(), text });
    wSave(row, d, 4);
    wBusy(true);
    const res = await wAsk(t, d, 'notes', { text });
    wBusy(false);
    d.r2n = res || { error: true };
    if (res && res.notes) res.notes = res.notes.filter(x => x && x.quote && text.indexOf(x.quote) > -1);
    wSave(row, d, 5); render(); window.scrollTo(0, 0);
  },
  // A note tapped: its words are selected in the text (and scrolled to).
  wGo: el => {
    const ta = $('#wtext'), q = el.dataset.q; if (!ta || !q) return;
    const i = ta.value.indexOf(q);
    if (i < 0) { toast('Этого места больше нет — похоже, ты его уже исправил'); return; }
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(i, i + q.length);
    const y = ta.getBoundingClientRect().top + window.scrollY + ta.scrollHeight * (i / Math.max(1, ta.value.length)) - 160;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  },
  wView: el => { UI.wView = el.dataset.v; render(); },
  // Parts: the editor's notes on one part; his answer to a note; moving between parts; then spelling.
  wPart: async () => {
    const { t, row, d } = wGet(); if (!row || UI.wBusy || !t.parts) return;
    const pi = Math.min(num(d.pi, 0), t.parts.length - 1), P = t.parts[pi], cur = wPart(d);
    cur.text = (($('#wtext') || {}).value || cur.text || '').trim();
    const min = Math.max(15, Math.round(P.target[0] * 0.6));
    if (wCount(cur.text) < min) { toast('Пока ' + wCount(cur.text) + ' ' + plural(wCount(cur.text), 'слово', 'слова', 'слов') + '. Нужно хотя бы ' + min + ', цель — ' + P.target[0] + '–' + P.target[1] + '.', true); wLocal(row, d); return; }
    if (!cur.first) cur.first = cur.text; // exactly as he wrote it, before any note
    wSave(row, d, 2);
    wBusy(true);
    const res = await wAsk(t, d, 'part', { part: P.t, question: P.q, text: cur.text, before: (d.parts || []).slice(0, pi).map(x => x && x.text).filter(Boolean).join('\n\n'), words: P.words || [] });
    wBusy(false);
    const live = $('#wtext'); if (live) cur.text = live.value;
    cur.notes = res && Array.isArray(res.notes) ? res.notes.filter(x => x && x.quote && cur.text.indexOf(x.quote) > -1).slice(0, 3) : [];
    cur.strength = (res && res.strength) || ''; cur.error = !res; cur.resp = [];
    cur.checks = (cur.checks || []).concat([{ at: wNow(), text: cur.text, res: res || 'error' }]);
    wSave(row, d, 2); render();
  },
  wResp: el => {
    const { t, row, d } = wGet(); if (!row) return;
    wKeepScreen(t, row, d);
    const cur = wPart(d); cur.resp = cur.resp || []; cur.resp[Number(el.dataset.j)] = el.dataset.v || null;
    wLocal(row, d); render();
  },
  wPartGo: el => {
    const { t, row, d } = wGet(); if (!row) return;
    wKeepScreen(t, row, d); d.pi = Number(el.dataset.s);
    wSave(row, d, 2); render(); window.scrollTo(0, 0);
  },
  wPartNext: async () => {
    const { t, row, d } = wGet(); if (!row || UI.wBusy || !t.parts) return;
    wKeepScreen(t, row, d);
    const N = t.parts.length, pi = Math.min(num(d.pi, 0), N - 1);
    if (pi < N - 1) { d.pi = pi + 1; wSave(row, d, 2); render(); window.scrollTo(0, 0); return; }
    // All parts written: one text, a paragraph per part. «Как написал» = each part as he first sent it to the editor;
    // the practice items come from the text as it is now, before the spelling check.
    d.text = d.parts.map(x => String((x && x.text) || '').trim()).filter(Boolean).join('\n\n');
    d.draft = d.parts.map(x => String((x && (x.first || x.text)) || '').trim()).filter(Boolean).join('\n\n');
    d.prespell = d.text;
    d.versions = (d.versions || []).filter(v => v.k !== 'draft' && v.k !== 'prespell').concat([{ k: 'draft', at: wNow(), text: d.draft }, { k: 'prespell', at: wNow(), text: d.text }]);
    wSave(row, d, 2);
    await wSpell(t, d);
    wSave(row, d, 3); render(); window.scrollTo(0, 0);
  },
  wRespell: async () => {
    const { t, row, d } = wGet(); if (!row || UI.wBusy) return;
    wKeepScreen(t, row, d);
    await wSpell(t, d);
    wSave(row, d, 3); render();
  },
  wDeck: el => { const row = wRow(el.dataset.id); if (row) wMakeDeck(row, true); },
  wFix1: async () => {
    const { t, row, d } = wGet(); if (!row || UI.wBusy) return;
    const text = ($('#wtext') || {}).value || d.text || d.draft;
    d.text = text;
    d.versions.push({ k: 'fix1', at: wNow(), text });
    wSave(row, d, 4);
    wBusy(true);
    const res = await wAsk(t, d, 'review2', { draft: d.draft, hints: (d.r1 || {}).hints || [], text });
    wBusy(false);
    d.r2 = res || { error: true };
    if (res && res.errors) d.errors = res.errors;
    wSave(row, d, 5); render(); window.scrollTo(0, 0);
  },
  wFinal: () => {
    const { t, row, d } = wGet(); if (!row) return;
    const text = (($('#wtext') || {}).value || d.text || '').trim();
    if (wCount(text) < t.minWords) { toast('Текст стал слишком коротким', true); return; }
    d.text = text; d.final = text; d.title = (($('#wtitle') || {}).value || '').trim() || (t.gifts[d.gift] || [])[0];
    d.versions.push({ k: 'final', at: wNow(), text });
    const paid = (D.ledger || []).some(l => l.kind === 'write' && l.ref === row.id);
    const ops = paid ? [] : [ledger('write', wReward(t), row.id, d.title)];
    if (!paid) d.paid = wReward(t);
    wSave(row, d, wDoneStep(t), 'done', ops);
    if (!paid) toast('+' + coins(wReward(t)));
    // «Мои ошибки» is retired: no new drills; his mistakes go into Форсаж by hand.
    location.hash = '#/write/' + row.id; render(); window.scrollTo(0, 0);
  },
  wPar: el => { location.hash = '#/wpar/' + el.dataset.id; },
  dAns: el => {
    const s = UI.dr; if (!s || s.picked != null) return;
    const x = (D.drills || []).find(y => y.id === s.q[s.i]); if (!x) return;
    const k = Number(el.dataset.k), ok = s.opts[k] === x.r, td = today();
    s.picked = k;
    const upd = Object.assign({}, x);
    if (!s.again[x.id]) upd.ok = ok ? '1' : '0'; // the latest first try counts for the manga gate
    if (ok) {
      if (!s.again[x.id]) s.first++;
      // A day counts only if he got it right first time that day; after 1 day it comes back tomorrow, after 2 in three days.
      if (String(x.last) !== td && !s.again[x.id]) { upd.days = num(x.days, 0) + 1; upd.last = td; }
      upd.due = num(upd.days, 0) >= 2 ? '' : addDays(td, 1);
    } else {
      upd.due = td;
      if (!s.again[x.id]) { s.again[x.id] = 1; s.q.push(x.id); } // once more at the end
    }
    const ops = [{ t: 'Drills', rows: [upd].concat(ok && num(upd.days, 0) >= 2 && !drLearnt(x) ? drExtras(x.pattern) : []) }];
    save(ops); render();
  },
  dMore: () => { const q = drMoreQ(); UI.dr = { day: today(), q, n0: q.length, i: 0, first: 0, again: {}, extra: true, picked: null }; render(); window.scrollTo(0, 0); },
  dNext: () => {
    const s = UI.dr; if (!s) return;
    s.i++; s.picked = null;
    if (s.i >= s.q.length && s.q.length && s.first >= drNeed(s.n0 || s.q.length) && !drDays().has(s.day)) {
      const c = Math.max(0, num(S().drill_reward, 1));
      save([ledger('drill', c, s.day, 'Мои ошибки')]); if (c > 0) toast('+' + coins(c));
    }
    render(); window.scrollTo(0, 0);
  },
});
function wKeepPlan(d) { [1, 2, 3].forEach(i => { const el = $('#wp' + i); if (el) d.plan[i] = el.value.trim(); }); }

// ------------------------------------------------------------------ «Форсаж» ---
/* Replaces «Мои ошибки» (2026-12-07). One rule a session (~5 min): the rule with the English contrast, clean examples
   and his own lines, then practice. Content: forsazh.js (FZ_UNITS), made from his drafts by hand.
   Item types: sprint (60 s, two-four big keys), fix (tap the mistake, then the fix), type (he writes the form himself),
   pick (gap, 2-3 options), build (tiles; only where word order is the rule).
   Each session is a Forsazh row; a unit's stars and next date are replayed from them. The first session of a day
   is the manga key (a Ledger 'drill' row, as before, so streaks and the weekly bonus carry on). At most 2 a day. */
const FZ_INTERVAL = [1, 2, 5, 14], FZ_PER_DAY = 2, FZ_FAST = { pick: 4000, fix: 6000, build: 15000, type: 8000 };
const fzOn = () => !EN() && typeof FZ_UNITS !== 'undefined' && FZ_UNITS.length > 0;
const fzUnit = id => (typeof FZ_UNITS !== 'undefined' ? FZ_UNITS : []).find(u => u.id === id);
// A session's row is saved from the start and updated after every step and answer (step = where he is, state = what is
// needed to resume). Only finished rows (step 'done'; older rows have no step) count for stars, the daily limit and the key.
const fzFull = x => !x.step || x.step === 'done';
const fzRows = () => (D.forsazh || []).filter(fzFull).sort((a, b) => String(a.date).localeCompare(String(b.date))); // stable: same-day rows stay in saved order (ids are random)
const fzTodayN = () => (D.forsazh || []).filter(x => fzFull(x) && String(x.date) === today()).length;
const fzPartial = id => (D.forsazh || []).filter(x => !fzFull(x) && String(x.date) === today() && fzUnit(x.unit) && (!id || x.unit === id)).pop();
// Sprint points: +1 for a right answer, -FZ_HIT for a mistake, so speed and accuracy both count. The best round of a
// session decides its star: FZ_STAR points or more is +1, under FZ_LOW is -1. Rules without a sprint: % right in the tasks.
const FZ_HIT = 3, FZ_STAR = 30, FZ_LOW = 10, FZ_TOP = 60;
const fzOch = n => plural(Math.abs(n), 'очко', 'очка', 'очков');
const fzPts = r => num(r.ok, 0) - FZ_HIT * num(r.bad, 0);
function fzRowPts(x) {
  if (!(num(x.sp_ok, 0) + num(x.sp_bad, 0))) return null;
  let rs = null; try { rs = (JSON.parse(x.miss || '{}') || {}).rounds; } catch (e) {}
  return rs && rs.length ? Math.max(...rs.map(fzPts)) : fzPts({ ok: x.sp_ok, bad: x.sp_bad });
}
function fzProg(id) {
  const p = { stars: 0, runs: 0, last: '', due: '', best: 0 };
  fzRows().filter(x => x.unit === id).forEach(x => {
    const pts = fzRowPts(x), acc = num(x.total, 0) ? num(x.first, 0) / num(x.total, 0) : 0;
    const up = pts === null ? acc >= 0.9 : pts >= FZ_STAR, down = pts === null ? acc < 0.7 : pts < FZ_LOW;
    if (up) p.stars = Math.min(3, p.stars + 1); else if (down) p.stars = Math.max(0, p.stars - 1);
    p.runs++; p.last = String(x.date); p.due = addDays(p.last, FZ_INTERVAL[p.stars]); if (pts !== null) p.best = Math.max(p.best, pts);
  });
  return p;
}
/** Today's rule: an overdue one with the fewest stars, else the next new one (units are in order of how often he slips). */
function fzToday() {
  const part = fzPartial();
  if (part) return fzUnit(part.unit);
  const done = new Set((D.forsazh || []).filter(x => fzFull(x) && String(x.date) === today()).map(x => x.unit));
  const cand = FZ_UNITS.filter(u => !done.has(u.id));
  const due = cand.filter(u => { const p = fzProg(u.id); return p.runs && p.due <= today(); })
    .sort((a, b) => fzProg(a.id).stars - fzProg(b.id).stars || fzProg(a.id).due.localeCompare(fzProg(b.id).due));
  return due[0] || cand.find(u => !fzProg(u.id).runs) || null;
}
const fzStars = n => '★'.repeat(n) + '☆'.repeat(3 - n);
const fzJoin = a => a.reduce((s, t, i) => s + (i && !/^[,.!?:»]$/.test(t) && a[i - 1] !== '«' ? ' ' : '') + t, '');
const fzIsP = t => /^[,.!?:«»—]$/.test(t);
const fzNorm = s => String(s).toLowerCase().replace(/ё/g, 'е').replace(/[^а-я-]/g, '');

function fzTile() {
  if (!fzOn()) return '';
  const t = fzToday(), n = fzTodayN();
  const line = n >= FZ_PER_DAY || !t ? 'На сегодня всё' : (fzPartial() ? 'Продолжить: ' : n ? 'Можно ещё одно: ' : 'Сегодня: ') + t.title;
  return `<a class="tile light row" href="#/fz" style="gap:14px;flex-direction:row;align-items:center"><span style="font-size:28px">⚡</span>
    <div class="grow"><div class="t">Работа над ошибками</div><div class="small muted">${esc(line)}${drStreak() ? ' · 🔥 ' + drStreak() : ''}${drBlocks() ? ' · <b style="color:var(--amber)">сначала это</b>' : ''}</div></div><span class="pill">›</span></a>`;
}

VIEWS.fz = r => {
  if (!fzOn()) { location.hash = '#/home'; return null; }
  if (r.a) {
    const u = fzUnit(r.a); if (!u) { location.hash = '#/fz'; return null; }
    if (!UI.fz || UI.fz.u.id !== u.id) {
      if (fzTodayN() >= FZ_PER_DAY) { location.hash = '#/fz'; return null; }
      const part = fzPartial(u.id);
      if (!(part && fzResume(u, part))) fzStart(u);
    }
    return fzView();
  }
  fzStop();
  const t = fzToday(), n = fzTodayN();
  return `<div class="page">${`<header class="head">${backBtn('home')}<h1>Работа над ошибками</h1>${drStreak() ? `<span class="pill">🔥 ${drStreak()}</span>` : ''}</header>`}
    <div class="muted">Одно правило за раз, около пяти минут. Сначала правило и примеры, потом тренировка.</div>
    ${n < FZ_PER_DAY && t ? `<a class="card row" href="#/fz/${t.id}" style="gap:14px;background:var(--dark);color:#fff;border-color:var(--dark)">
        <span style="font-size:34px">⚡</span><div class="grow"><div class="small" style="color:var(--dark-muted)">${fzPartial() ? 'Продолжить с того места, где остановился' : n ? 'Можно ещё одно сегодня' : 'Сегодня'}</div><b style="font-size:20px">${esc(t.title)}</b><div class="small" style="color:var(--dark-muted)">${esc(t.sub)}</div></div><span class="pill" style="color:var(--ink)">Начать ›</span></a>`
      : `<div class="card"><b>На сегодня всё.</b> <span class="muted">${drPassed() && mangaOn() ? 'Манга открыта. ' : ''}Завтра — следующее правило.</span></div>`}
    <h2 style="margin:8px 0 0">Все правила</h2>
    ${FZ_UNITS.map(u => { const p = fzProg(u.id), open = n < FZ_PER_DAY; return `<${open ? `a href="#/fz/${u.id}"` : 'div'} class="card row" style="gap:14px">
      <div class="grow"><b style="font-size:18px">${esc(u.title)}</b><div class="small muted">${esc(u.sub)}</div></div>
      <div class="stack" style="align-items:flex-end;gap:2px"><span class="fz-stars">${fzStars(p.stars)}</span><span class="tiny muted">${p.runs ? (p.due > today() ? 'снова ' + dateRu(p.due) : 'пора повторить') : 'новое'}</span></div></${open ? 'a' : 'div'}>`; }).join('')}
  </div>`;
};

function fzStart(u) {
  fzStop();
  UI.fz = { u, rowId: rid(), date: today(), step: 'rule', q: shuffleArr(u.practice.map((x, k) => ({ k }))), i: 0, first: 0, again: {}, times: [], missed: [], sp: null, spAll: [] };
  fzRec();
}
/** Back to where he stopped today (same row). A sprint cut short starts again from its «Старт» screen. */
function fzResume(u, row) {
  let st; try { st = JSON.parse(row.state || '{}'); } catch (e) { return false; }
  const n = u.practice.length;
  if (!Array.isArray(st.q) || st.q.some(k => !(k >= 0 && k < n))) return false;
  fzStop();
  let miss = []; try { miss = JSON.parse(row.miss || '{}').items || []; } catch (e) { /* none */ }
  const S = UI.fz = { u, rowId: row.id, date: String(row.date), step: st.step || 'rule', q: st.q.map(k => ({ k })), i: num(st.i, 0), first: num(row.first, 0),
    again: st.again || {}, times: st.times || [], missed: miss, sp: null, spAll: st.spAll || [] };
  if (S.step === 'sprint') S.step = 'sprintGo';
  if (S.step === 'item') { if (S.i < S.q.length) fzPrep(); else if (u.sprint) S.step = 'sprintGo'; else { S.i = S.q.length - 1; fzFinish(); } }
  return true;
}
/** Everything so far, as one Forsazh row (the same id from start to finish). */
function fzRow(step) {
  const S = UI.fz, u = S.u, cur = S.q[S.i];
  const rounds = S.spAll.concat(S.sp && S.sp.over ? [S.sp] : []).map(x => ({ ok: x.ok, bad: x.bad, miss: x.miss || [] }));
  const sp_ok = rounds.reduce((a, x) => a + x.ok, 0), sp_bad = rounds.reduce((a, x) => a + x.bad, 0);
  const secs = S.times.length ? Math.round(S.times.reduce((a, b) => a + b, 0) / S.times.length / 100) / 10 : 0;
  const at = S.step === 'item' ? S.i + (cur && cur.done ? 1 : 0) : 0;
  const row = { id: S.rowId, date: S.date, unit: u.id, first: S.first, total: u.practice.length, secs, sp_ok, sp_bad,
    miss: JSON.stringify({ items: S.missed, sprint: [].concat(...rounds.map(x => x.miss)).slice(0, 40), rounds: rounds.map(x => ({ ok: x.ok, bad: x.bad })) }),
    step: step || S.step, state: step === 'done' ? '' : JSON.stringify({ step: S.step, q: S.q.map(x => x.k), i: at, again: S.again, times: S.times, spAll: rounds }) };
  return { row, rounds, sp_ok, secs };
}
function fzRec() { if (UI.fz && UI.fz.step !== 'done' && !UI.fz.result) save([{ t: 'Forsazh', rows: [fzRow().row] }]); }
const fzSteps = () => UI.fz.u.sprint ? 4 : 3;
function fzStop() { if (UI.fz && UI.fz.sp) clearInterval(UI.fz.sp.timer); if (UI.fz && UI.fz.step !== 'done') UI.fz = null; else if (UI.fz) UI.fz = null; }
const fzCur = () => UI.fz.q[UI.fz.i];
const fzItem = () => UI.fz.u.practice[fzCur().k];
function fzHead(right) { return `<header class="head"><a class="icon-btn" href="#/fz" aria-label="Назад">${ICON.back}</a><h1>${esc(UI.fz.u.title)}</h1>${right || ''}</header><div class="fz-bar"><i id="fzbar" style="width:${fzPct()}%"></i></div>`; }
/** One bar for the whole session: rule, examples, tasks, then the sprint, which is the very end. */
function fzPct() {
  const S = UI.fz, n = S.q.length || 1, top = S.u.sprint ? 80 : 100;
  if (S.result || S.step === 'done') return 100;
  if (S.step === 'rule') return 3;
  if (S.step === 'ex') return 10;
  if (S.step === 'item') return 15 + Math.round((top - 15) * S.i / n);
  if (S.step === 'sprint' && S.sp) return 80 + Math.round(20 * (120 - S.sp.left) / 120);
  return 80;
}

function fzView() {
  const S = UI.fz, u = S.u;
  if (S.step === 'rule') return `<div class="page">${fzHead(`<span class="pill">шаг 1 из ${fzSteps()}</span>`)}
    <section class="card fz-rule">${u.rule.map(p => `<p>${p}</p>`).join('')}</section>
    ${fzProg(u.id).runs ? '<div class="small muted">Ты уже встречал это правило — освежи и вперёд.</div>' : ''}
    <button class="btn" data-act="fzGo" data-s="ex" style="align-self:flex-start">Покажи, как это звучит ›</button></div>`;
  if (S.step === 'ex') return `<div class="page">${fzHead(`<span class="pill">шаг 2 из ${fzSteps()}</span>`)}
    <section class="card">${u.examples.map(e => `<div class="fz-ex"><div class="fz-ru">${e.ru}</div><div class="small muted">${esc(e.en)}</div></div>`).join('')}</section>
    <section class="card stack" style="gap:10px"><b>Как было в твоих рассказах</b>
      <div class="fz-his">${u.his.map(h => `<span class="bad">${esc(h[0])}</span><span class="muted">→</span><span class="good">${esc(h[1])}</span>`).join('')}</div></section>
    <button class="btn" data-act="fzGo" data-s="item" style="align-self:flex-start">Тренироваться ›</button></div>`;
  if (S.step === 'sprintGo') return `<div class="page">${fzHead(`<span class="pill">шаг 4 из 4</span>`)}<section class="card stack" style="gap:14px;align-items:center;text-align:center">
      <div style="font-size:44px">⚡</div><b style="font-size:24px">Последний шаг — спринт</b>
      <div style="font-size:18px">2 минуты. Верный ответ: <b style="color:var(--green)">+1</b>, ошибка: <b style="color:var(--red)">−${FZ_HIT}</b>.<br>Быстро и без ошибок — дотянешь до ⭐ (${FZ_STAR} очков) и получишь звезду.<br>Когда время выйдет — всё готово${drPassed() ? '' : ', и книги с мангой откроются'}.</div>
      <button class="btn" data-act="fzGo" data-s="sprint" style="width:auto">Старт ⚡</button></section></div>`;
  if (S.step === 'sprint') return fzSprintView();
  if (S.step === 'item') return fzItemView();
  return fzDoneView();
}

// --- sprint (the last step): 2 minutes, a gap marked (x) or (x|y), big keys
const fzAns = w => (w.match(/\((.+?)\)/) || [])[1] || '';
const fzShow = (w, open) => open ? w.replace(/\((.+?)\)/, (m, x) => x.split('|')[0]) : w.replace(/\(.+?\)/, UI.fz.u.sprint.dash || UI.fz.u.sprint.pre ? '__' : '_');
function fzKeys(w) { const sp = UI.fz.u.sprint, r = fzAns(w).split('|')[0]; return sp.sets ? sp.sets.find(s => s.indexOf(r) > -1) || sp.sets[0] : sp.buttons; }
function fzSprintStart() {
  const S = UI.fz;
  if (S.sp && S.sp.timer) clearInterval(S.sp.timer);
  S.sp = { left: 120, words: shuffleArr(S.u.sprint.words), i: 0, ok: 0, bad: 0, miss: [], flash: '', lock: false };
  S.step = 'sprint';
  fzRun(S.sp);
}
// The clock stops when he leaves the page and goes on when he is back (it used to stay frozen, so the sprint never ended).
function fzRun(sp) {
  sp.timer = setInterval(() => {
    if (!UI.fz || UI.fz.sp !== sp || route().name !== 'fz') { clearInterval(sp.timer); sp.timer = null; return; }
    sp.left--; const t = $('#fztm'); if (t) t.textContent = sp.left + ' с';
    if (sp.left <= 0) { clearInterval(sp.timer); sp.timer = null; sp.over = true; if (UI.fz.result) fzMore(); else fzFinish(); render(); }
    const b = $('#fzbar'); if (b) b.style.width = fzPct() + '%';
  }, 1000);
}
function fzSprintView() {
  const S = UI.fz, sp = S.sp, u = S.u, cfg = u.sprint;
  if (!sp.over && !sp.timer) fzRun(sp);
  if (sp.over) return fzDoneView();
  const w = sp.words[sp.i % sp.words.length], long = cfg.dash || cfg.pre;
  return `<div class="page">${fzHead(`<span class="pill" id="fztm" style="font-weight:700">${sp.left} с</span>`)}
    <section class="card fz-sprint">${fzPowHtml(sp)}<div class="small muted">${esc(cfg.ask || 'Какая буква? Быстро!')}</div>
      <div class="fz-word ${sp.flash} ${long ? 'long' : ''}">${esc(fzShow(w, !!sp.flash))}</div>
      <div class="fz-keys">${fzKeys(w).map(b => `<button class="fz-key ${long ? 'end' : ''}" data-act="fzKey" data-b="${esc(b)}">${cfg.dash ? '-' : ''}${esc(b)}${cfg.pre ? '-' : ''}</button>`).join('')}</div>
      ${cfg.hint ? `<div class="tiny muted" style="margin-top:8px">${esc(cfg.hint)}</div>` : ''}
      </section></div>`;
}
/** The points bar: rises a little with every right answer, drops hard on a mistake; the ⭐ line is where the star is. */
const fzPowPct = v => Math.max(0, Math.min(100, v / FZ_TOP * 100));
function fzPowHtml(sp) {
  const v = fzPts(sp), shown = sp.shown == null ? v : sp.shown, star = v >= FZ_STAR;
  return `<div class="fz-pow-wrap"><div class="fz-pow ${sp.flash === 'no' ? 'hit' : ''} ${star ? 'star' : ''}"><i id="fzpow" style="width:${fzPowPct(shown)}%"></i>
      <span class="fz-line" style="left:${fzPowPct(FZ_STAR)}%"><b>⭐</b></span>
      ${sp.flash ? `<span class="fz-delta ${sp.flash}" style="left:${fzPowPct(v)}%">${sp.flash === 'ok' ? '+1' : '−' + FZ_HIT}</span>` : ''}</div>
    <div class="fz-pts"><b id="fzpts">${v}</b> ${fzOch(v)} · ${star ? '⭐ есть!' : 'до ⭐ ' + (FZ_STAR - v)}</div></div>`;
}
/** Slide the bar from where it was to the new value (render() rebuilds it, so the move is started by hand). */
function fzPowGo(sp) {
  const v = fzPts(sp); sp.shown = v;
  requestAnimationFrame(() => requestAnimationFrame(() => { const b = $('#fzpow'); if (b) b.style.width = fzPowPct(v) + '%'; }));
}

// --- the other items
function fzPrep() {
  const it = fzItem(), c = fzCur();
  c.t0 = Date.now(); c.done = false; c.right = null; c.pickedK = -1;
  if (it.type === 'build') { c.pool = shuffleArr(it.answer.concat(it.extra || []).map((t, id) => ({ t, id }))); c.chosen = []; }
  if (it.type === 'pick') c.opts = shuffleArr([it.r].concat(it.w));
  if (it.type === 'type') c.val = '';
  if (it.type === 'fix') {
    c.toks = []; let m; const re = /\[\[(.+?)\]\]|(\S+)/g;
    while ((m = re.exec(it.s))) c.toks.push(m[1] != null ? { t: m[1], bad: true } : { t: m[2], bad: false });
    c.stage = 1; c.tapped = -1; c.missFind = false; c.opts = shuffleArr([it.r].concat(it.w));
  }
}
function fzItemView() {
  const S = UI.fz, it = fzItem(), c = fzCur(), n = S.q.length;
  const top = fzHead(`<span class="pill">задание ${S.i + 1} из ${n}</span>`);
  const opt = (o, k, act) => `<button class="fz-opt ${!c.done ? '' : o === it.r ? 'right' : k === c.pickedK ? 'wrong' : 'off'}" data-act="${act}" data-k="${k}" ${c.done ? 'disabled' : ''}>${esc(o)}</button>`;
  let body = '';
  if (it.type === 'build') {
    body = `<div class="small muted">Собери по-русски${(it.extra || []).length ? ' (есть лишнее)' : ''}:</div><div class="fz-q"><i>${esc(it.en)}</i></div>
      <div class="fz-ans ${c.done ? (c.right ? 'right' : 'wrong') : ''}">${c.chosen.map((id, j) => { const t = c.pool.find(x => x.id === id).t; return `<button class="fz-t ${fzIsP(t) ? 'p' : ''}" data-act="fzUnpick" data-j="${j}" ${c.done ? 'disabled' : ''}>${esc(t)}</button>`; }).join('') || '<span class="muted small">Нажимай на слова по порядку</span>'}</div>
      <div class="fz-pool">${c.pool.map(x => `<button class="fz-t ${fzIsP(x.t) ? 'p' : ''} ${c.chosen.indexOf(x.id) > -1 ? 'gone' : ''}" data-act="fzPick" data-id="${x.id}" ${c.done ? 'disabled' : ''}>${esc(x.t)}</button>`).join('')}</div>
      ${c.done ? fzFeedback(fzJoin(it.answer)) : `<button class="btn" data-act="fzCheck" ${c.chosen.length ? '' : 'disabled'} style="align-self:flex-start">Проверить</button>`}`;
  } else if (it.type === 'pick') {
    const long = it.ctx.trim() === '___';
    body = `<div class="small muted">${long ? 'Как правильно?' : 'Что встанет в пропуск?'}</div>
      ${long ? '' : `<div class="fz-q">${esc(it.ctx).replace('___', c.done ? `<u>${esc(it.r)}</u>` : '<span class="fz-gap">&nbsp;</span>')}</div>`}
      <div class="fz-opts ${long || c.opts.some(o => o.length > 18) ? 'col' : ''}">${c.opts.map((o, k) => opt(o, k, 'fzOpt')).join('')}</div>${c.done ? fzFeedback() : ''}`;
  } else if (it.type === 'type') {
    body = `<div class="small muted">Скажи одним словом — напиши:</div>
      <div class="fz-q">${esc(it.s).replace(/\[\[(.+?)\]\]/, (m, x) => c.done ? `<u>${esc(it.r[0])}</u>` : `<s class="muted">${x}</s>`)}</div>
      <form data-fz="type" class="row wrap" style="gap:10px"><input class="field" id="fzin" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" style="font-size:22px;max-width:320px" value="${esc(c.val || '')}" ${c.done ? 'disabled' : ''}>${c.done ? '' : '<button class="btn">Проверить</button>'}</form>
      ${c.done ? fzFeedback(it.r.join(' или ')) : ''}`;
  } else if (it.type === 'fix') {
    body = `<div class="small muted">${c.stage === 1 ? 'Найди ошибку — нажми на неё.' : 'Как исправить?'}</div>
      <div class="fz-sent">${c.toks.map((x, i) => `<button class="fz-tok ${c.stage > 1 && x.bad && !(c.done && c.right) ? 'bad' : ''} ${c.tapped === i && !x.bad ? 'miss' : ''}" data-act="fzTok" data-i="${i}" ${c.stage > 1 ? 'disabled' : ''}>${esc(c.done && x.bad ? it.r : x.t)}</button>`).join('')}</div>
      ${c.stage === 2 ? `<div class="fz-opts">${c.opts.map((o, k) => opt(o, k, 'fzFix')).join('')}</div>` : ''}${c.done ? fzFeedback(c.right ? '' : it.r) : ''}`;
  }
  return `<div class="page">${top}<section class="card stack" style="gap:18px">${body}</section></div>`;
}
function fzFeedback(rightText) {
  const c = fzCur(), fast = c.right && c.ms < FZ_FAST[fzItem().type];
  return `<div class="stack" style="gap:8px;font-size:18px">${c.right ? `<div><b style="color:var(--green)">Верно!</b> ${fast ? '<span class="fz-fast">⚡ быстро</span>' : ''}</div>`
      : `<div><b style="color:var(--red)">Не так.</b>${rightText ? ` Правильно: <b>${esc(rightText)}</b>` : ''} <span class="muted small">Это задание вернётся в конце.</span></div>`}
    <button class="btn" data-act="fzNext" style="align-self:flex-start">Дальше ›</button></div>`;
}
function fzAnswer(right) {
  const S = UI.fz, c = fzCur();
  c.done = true; c.right = right; c.ms = Date.now() - c.t0;
  if (!S.again[c.k]) { S.times.push(c.ms); if (right) S.first++; }
  if (!right && !S.again[c.k]) { S.again[c.k] = 1; S.q.push({ k: c.k }); S.missed.push(c.k); }
  fzRec();
  render();
}
function fzFinish() {
  const S = UI.fz, u = S.u;
  if (S.sp && S.sp.timer) clearInterval(S.sp.timer);
  if (S.sp) S.sp.over = true;
  const bestBefore = fzProg(u.id).best, before = fzProg(u.id).stars, first = !drPassed();
  const { row, rounds, sp_ok, secs } = fzRow('done');
  const c = Math.max(0, num((D.settings || {}).drill_reward, 1));
  save([{ t: 'Forsazh', rows: [row] }].concat(first ? [ledger('drill', c, today(), 'Работа над ошибками')] : []));
  if (first && c > 0) toast('+' + coins(c));
  const p = fzProg(u.id);
  S.result = { before, bestBefore, stars: p.stars, due: p.due, secs, sp_ok, rounds: rounds.length };
  S.step = 'done';
}
/** An extra sprint round after the end: the same row, updated. */
function fzMore() {
  const S = UI.fz, { row, rounds, sp_ok } = fzRow('done');
  save([{ t: 'Forsazh', rows: [row] }]);
  const p = fzProg(S.u.id);
  Object.assign(S.result, { sp_ok, rounds: rounds.length, stars: p.stars, due: p.due });
  S.step = 'done';
}
function fzDoneView() {
  const S = UI.fz, u = S.u, r = S.result, last = S.sp && S.sp.over ? S.sp : null;
  const prev = Math.max(r.bestBefore || 0, ...S.spAll.map(fzPts)), pts = last ? fzPts(last) : 0;
  const best = Math.max(pts, ...S.spAll.map(fzPts)), hasPrev = r.bestBefore > 0 || S.spAll.length;
  const open = drPassed() ? (mangaOn() ? 'Книги и манга открыты.' : 'Книги открыты.') : '';
  const fixed = k => { const it = u.practice[k]; return it.type === 'build' ? fzJoin(it.answer) : it.type === 'pick' ? it.ctx.replace('___', it.r) : it.s.replace(/\[\[.+?\]\]/, [].concat(it.r)[0]); };
  return `<div class="page">${fzHead()}<section class="card stack" style="gap:12px;align-items:flex-start">
    <div style="font-size:44px">🎉</div><b style="font-size:26px">Готово!${open ? ' ' + open : ''}</b>
    <div>Задания с первого раза: <b>${S.first} из ${u.practice.length}</b></div>
    ${last ? `<div>⚡ Спринт: <b>${pts} ${fzOch(pts)}</b> (верно ${last.ok} × 1${last.bad ? `, ошибок ${last.bad} × −${FZ_HIT}` : ', без ошибок!'})${pts > prev && hasPrev ? ' — новый рекорд!' : hasPrev ? ' · рекорд ' + Math.max(prev, pts) : ''}</div>
    <div>${best >= FZ_STAR ? '⭐ Дотянул до звезды!' : `До звезды не хватило <b>${FZ_STAR - best}</b> ${fzOch(FZ_STAR - best)} — можно ещё раунд.`}</div>` : ''}
    <div class="fz-stars" style="font-size:28px">${fzStars(r.stars)}</div>
    <div class="small muted">Это правило снова: ${dateRu(r.due)}.</div>
    ${S.missed.length || (last && last.miss.length) ? `<div class="stack" style="gap:6px"><b>Над чем ещё поработать</b>${S.missed.map(k => `<div class="small">• ${esc(fixed(k))}</div>`).join('')}${last ? last.miss.map(m => `<div class="small">• ${esc(m)}</div>`).join('') : ''}</div>` : ''}
    <div class="row wrap" style="gap:10px">${drPassed() && mangaOn() ? '<a class="btn" href="#/manga">📖 Манга ›</a>' : ''}${u.sprint ? '<button class="btn ghost" data-act="fzAgain" style="width:auto">Ещё раунд ⚡</button>' : ''}<a class="btn ghost" href="#/fz">Готово</a></div></section></div>`;
}

Object.assign(ACTS, {
  fzGo: el => {
    const S = UI.fz; if (!S) return;
    const s = el.dataset.s;
    if (s === 'sprint') fzSprintStart();
    else if (s === 'item') { if (S.sp && S.sp.timer) clearInterval(S.sp.timer); S.step = 'item'; S.i = 0; fzPrep(); }
    else S.step = s;
    fzRec();
    render(); window.scrollTo(0, 0);
  },
  fzAgain: () => { const S = UI.fz; if (!S || !S.sp || !S.sp.over) return; S.spAll.push({ ok: S.sp.ok, bad: S.sp.bad, miss: S.sp.miss }); fzSprintStart(); render(); },
  fzKey: el => {
    const sp = UI.fz && UI.fz.sp; if (!sp || sp.lock || sp.over) return;
    const w = sp.words[sp.i % sp.words.length], good = fzAns(w).split('|').indexOf(el.dataset.b) > -1;
    if (good) { sp.ok++; sp.flash = 'ok'; } else { sp.bad++; sp.flash = 'no'; sp.miss.push(fzShow(w, true)); }
    sp.lock = true; render(); fzPowGo(sp);
    setTimeout(() => { if (UI.fz && UI.fz.sp === sp) { sp.flash = ''; sp.lock = false; sp.i++; if (!sp.over) render(); } }, good ? 180 : 1100);
  },
  fzPick: el => { fzCur().chosen.push(Number(el.dataset.id)); render(); },
  fzUnpick: el => { fzCur().chosen.splice(Number(el.dataset.j), 1); render(); },
  fzCheck: () => { const c = fzCur(); fzAnswer(fzJoin(c.chosen.map(id => c.pool.find(x => x.id === id).t)) === fzJoin(fzItem().answer)); },
  fzOpt: el => { const c = fzCur(); c.pickedK = Number(el.dataset.k); fzAnswer(c.opts[c.pickedK] === fzItem().r); },
  fzTok: el => {
    const c = fzCur(), i = Number(el.dataset.i);
    if (c.toks[i].bad) { c.stage = 2; render(); return; }
    c.tapped = i; c.missFind = true; render();
    setTimeout(() => { if (UI.fz && fzCur() === c) { c.stage = 2; render(); } }, 700);
  },
  fzFix: el => { const c = fzCur(); c.pickedK = Number(el.dataset.k); fzAnswer(c.opts[c.pickedK] === fzItem().r && !c.missFind); },
  fzNext: () => {
    const S = UI.fz; S.i++;
    if (S.i < S.q.length) fzPrep();
    else if (S.u.sprint && !S.sp) { S.step = 'sprintGo'; fzRec(); } // the sprint is the last step
    else fzFinish();
    render(); window.scrollTo(0, 0);
  },
});
document.addEventListener('submit', e => {
  if (!e.target.matches('[data-fz]')) return;
  e.preventDefault();
  if (!UI.fz || UI.fz.step !== 'item') return;
  const c = fzCur(), it = fzItem(), v = ($('#fzin') || {}).value || '';
  if (!v.trim() || c.done) return;
  c.val = v; fzAnswer(it.r.some(x => fzNorm(x) === fzNorm(v)));
});

/** Parent page: the last sessions and how far each one got. */
function fzParentHtml() {
  const where = x => {
    if (fzFull(x)) return '<b style="color:var(--green)">закончил</b>';
    let st = {}; try { st = JSON.parse(x.state || '{}'); } catch (e) { /* none */ }
    const n = (st.q || []).length;
    return '<b style="color:var(--amber)">остановился: ' + ({ rule: 'на правиле', ex: 'на примерах', sprintGo: 'перед спринтом', sprint: 'на спринте' }[x.step] || (x.step === 'item' ? 'задание ' + Math.min(num(st.i, 0) + 1, n) + ' из ' + n : esc(x.step))) + '</b>';
  };
  const rows = (D.forsazh || []).filter(x => fzUnit(x.unit)).slice(-8).reverse();
  return `<section class="stack" style="padding-top:18px;border-top:1px solid var(--line);gap:6px"><h2 style="margin:0">Работа над ошибками</h2>
    ${rows.map(x => `<div class="small"><b>${esc(dateRu(String(x.date)))}</b> · ${esc(fzUnit(x.unit).title)} · ${where(x)}<div class="muted">задания с первого раза: ${num(x.first, 0)} из ${num(x.total, 0)}${num(x.sp_ok, 0) + num(x.sp_bad, 0) ? ' · спринт: верно ' + num(x.sp_ok, 0) + ', ошибок ' + num(x.sp_bad, 0) + (fzFull(x) ? ', очки: ' + fzRowPts(x) : '') : ''}</div></div>`).join('')}</section>`;
}

// Script errors on his device go to the Bugs table (where = 'js …'), at most 5 per app start, so a crash we never see here is still on record.
(() => {
  let n = 0;
  const rep = m => {
    if (IS_LOCAL || !D || !connected() || /fetch|network|load failed|timeout|abort|Нет связи/i.test(String(m)) || n++ >= 5) return;
    try { save([{ t: 'Bugs', rows: [{ id: rid(), date: today(), where: 'js ' + location.hash.slice(0, 60), text: String(m).slice(0, 600), app: 'v' + APP_VERSION, device: navigator.userAgent.slice(0, 200) }] }]); } catch (e) { /* ignore */ }
  };
  window.addEventListener('error', e => rep((e.message || 'error') + ' @ ' + String(e.filename || '').split('/').pop() + ':' + e.lineno + ':' + e.colno + (e.error && e.error.stack ? '\n' + String(e.error.stack).slice(0, 400) : '')));
  window.addEventListener('unhandledrejection', e => rep('promise: ' + ((e.reason && (e.reason.stack || e.reason.message)) || e.reason)));
})();

// ---------------------------------------------------------------- «Мои ошибки» (retired 2026-12-07; data kept) ---
/* After a text is finished, the AI turns the mistakes of his FIRST draft into practice items (Drills rows:
   a sentence with a gap, the right form, wrong options, how he wrote it). He practises a few a day; an item is
   learnt when he gets it right first time on 2 different days (due again the next day). Weekly writing brings repetition. When he has learnt one
   item of a kind, a few more words of the same kind (W_PATTERNS extra) join, so the rule carries over. */
const DR_SIZE = 20; // one round; the manga bar is drill_gate right out of every 10
function wPat(k) { return (typeof W_PATTERNS !== 'undefined' && W_PATTERNS[k]) || { t: 'Другое', rule: '', extra: [] }; }
function drOpts(x) { try { const a = JSON.parse(x.w || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
const drLearnt = x => num(x.days, 0) >= 2;
function drDue() { const td = today(); return (D.drills || []).filter(x => !drLearnt(x) && String(x.due || '') <= td); }
/* The manga gate: each day the whole manga section stays shut until he has done one practice round of
   «Мои ошибки» (up to DR_SIZE) with drill_gate (default 5) of every 10 right on the first try.
   A passed day is a Ledger row kind 'drill', ref = date (its coins can be 0). Nothing due today = nothing to wait for.
   Passed days also feed a weekly bonus (3/5/7 days, like Блиц). drScore is shown only, not a gate. */
const drMine = () => (D.drills || []).filter(x => x.text_id !== 'extra');
function drScore() { const a = drMine(); return a.length ? Math.round(100 * a.filter(x => String(x.ok) === '1').length / a.length) : 100; }
const drGate = () => num(S().drill_gate, 5);
const drDays = () => new Set((D.ledger || []).filter(l => l.kind === 'drill').map(l => String(l.ref)));
const drPassed = () => drDays().has(today());
// A day he worked on a text in Мастерская opens the manga too (his text was saved that day).
const wroteToday = () => (D.texts || []).some(r => String(r.updated || '').slice(0, 10) === today() && (r.status === 'writing' || r.status === 'done'));
// Since 2026-12-07: books and manga wait for the day's first session of «Работа над ошибками» (or a day of writing).
const drBlocks = () => fzOn() && drGate() > 0 && !drPassed() && !wroteToday();
const drNeed = n => Math.min(n, Math.max(1, Math.ceil(n * drGate() / 10)));
function drStreak() { const days = drDays(), d = parseIso(today()); if (!days.has(iso(d))) d.setDate(d.getDate() - 1); let n = 0; while (days.has(iso(d))) { n++; d.setDate(d.getDate() - 1); } return n; }
function drWeekTiers() { const v = num(S().drill_week, 10); return [[3, Math.max(1, Math.round(v * 0.3))], [5, Math.max(1, Math.round(v * 0.5))], [7, v]]; }
function drGateLine() { return 'Сначала — работа над ошибками на сегодня, это около пяти минут. Потом книги и манга открыты на весь день.'; }
function drLockPage(title) {
  return `<div class="page"><header class="head">${backBtn('home')}<h1>${esc(title || 'Манга')}</h1></header><section class="card stack" style="gap:12px;align-items:flex-start">
    <div style="font-size:40px">🔒</div><b style="font-size:20px">Сначала — работа над ошибками</b><div>Это около пяти минут. Потом книги и манга открыты на весь день.</div>
    <a class="btn" href="#/fz" style="width:auto">Тренироваться ›</a></section></div>`;
}
function drMoreQ() {
  const rank = x => String(x.ok) === '0' ? 0 : String(x.ok) === '' ? 1 : 2;
  const due = drDue().map(x => x.id);
  return due.concat(shuffleArr(drMine().filter(x => String(x.ok) !== '1' && due.indexOf(x.id) < 0)).sort((a, b) => rank(a) - rank(b)).map(x => x.id)).slice(0, DR_SIZE);
}
async function wMakeDeck(row, loud) {
  if (!row || UI.wDeckBusy === row.id) return;
  const t = wTask(row.task), d = wData(row);
  if (!t || (D.drills || []).some(x => x.text_id === row.id)) return;
  UI.wDeckBusy = row.id;
  // Tasks in parts: the text just before the spelling check (his own fixes there are still mistakes worth practising).
  const draft = d.prespell || ((d.versions || []).find(v => v.k === 'draft') || {}).text || d.draft || '';
  let res = null;
  try { res = await api('write', { op: 'deck', task: wCtx(t, d), input: { draft, final: d.final || '' } }, 90000); } catch (e) { res = null; }
  UI.wDeckBusy = null;
  const td = today(), seen = {};
  const rows = ((res && res.items) || []).map(it => {
    const w = (Array.isArray(it.w) ? it.w : []).map(String).filter(x => x && x !== it.r);
    if (!it.r || !w.length || String(it.ctx || '').indexOf('___') < 0 || seen[it.r]) return null;
    seen[it.r] = 1;
    return { id: rid(), text_id: row.id, pattern: W_PATTERNS && W_PATTERNS[it.pattern] ? it.pattern : 'other', ctx: String(it.ctx), r: String(it.r), w: JSON.stringify(w.slice(0, 2)), mine: w[0], days: 0, due: td, last: '', added: td };
  }).filter(Boolean);
  if (!rows.length) { if (loud) toast('Не получилось сделать упражнения. Попробуй позже.', true); return; }
  save([{ t: 'Drills', rows }]);
  if (loud) { toast('Готово: ' + rows.length + ' ' + plural(rows.length, 'упражнение', 'упражнения', 'упражнений')); render(); }
}
// Once he has learnt one item of a kind, the extra words of that kind join (once).
function drExtras(pattern) {
  const P = wPat(pattern), td = today();
  const rows = (P.extra || []).map((x, i) => ({ id: 'x_' + pattern + '_' + i, text_id: 'extra', pattern, ctx: x.ctx, r: x.r, w: JSON.stringify(x.w), mine: '', days: 0, due: addDays(td, 1), last: '', added: td }))
    .filter(x => !(D.drills || []).some(y => y.id === x.id));
  return rows;
}
function drScoreHtml() {
  const sc = drScore();
  return `<div class="stack" style="gap:6px;width:100%"><div class="small">Всех ошибок верно с первого раза: <b>${sc}%</b></div><div class="dbar"><i style="width:${sc}%"></i></div></div>`;
}
function drillTile() {
  const all = D.drills || [];
  if (!all.length) return '';
  const due = drDue().length, left = all.filter(x => !drLearnt(x)).length;
  return `<a class="tile light row" href="#/drill" style="gap:14px;flex-direction:row;align-items:center"><span style="font-size:28px">🎯</span>
    <div class="grow"><div class="t">Мои ошибки</div><div class="small muted">${due ? 'На сегодня: ' + Math.min(due, DR_SIZE) + ' · ' : left ? 'На сегодня всё · ' : ''}${drStreak() ? '🔥 ' + drStreak() + ' · ' : ''}верно с первого раза ${drScore()}%${drBlocks() && mangaOn() ? ' · <b style="color:var(--amber)">до манги</b>' : ''}</div></div><span class="pill">›</span></a>`;
}
const drCtx = (ctx, fill, cls) => esc(ctx).replace('___', fill == null ? '<span class="dgap">___</span>' : `<span class="${cls || 'wgood'}">${esc(fill)}</span>`);

VIEWS.drill = () => { location.hash = '#/fz'; return null; };
VIEWS.drillOld = () => {
  const all = D.drills || [];
  const head = `<header class="head">${backBtn('home')}<h1>Мои ошибки</h1></header>`;
  if (!all.length) return `<div class="page">${head}<div class="empty">Здесь будут упражнения на ошибки из твоих текстов.</div></div>`;
  let s = UI.dr;
  if (!s || s.day !== today()) {
    const q = drDue().sort((a, b) => String(a.due).localeCompare(String(b.due)) || String(a.added).localeCompare(String(b.added))).slice(0, DR_SIZE).map(x => x.id);
    s = UI.dr = { day: today(), q, n0: q.length, i: 0, first: 0, again: {}, done: false, picked: null };
  }
  const learnt = all.filter(drLearnt).length;
  if (s.i >= s.q.length) {
    const next = all.filter(x => !drLearnt(x)).map(x => x.due).sort()[0];
    return `<div class="page">${head}<section class="card stack" style="gap:10px;align-items:flex-start">
      ${!s.q.length ? '<b style="font-size:22px">На сегодня всё</b>' : drPassed() ? `<b style="font-size:22px">${s.extra ? 'Раунд пройден' : 'Готово на сегодня'}</b><div>С первого раза: ${s.first} из ${s.n0 || s.q.length}.</div>`
        : `<b style="font-size:22px">Почти!</b><div>С первого раза: ${s.first} из ${s.n0 || s.q.length}. Нужно хотя бы ${drNeed(s.n0 || s.q.length)} — попробуй ещё раз, ошибки придут первыми.</div>`}
      ${drPassed() && mangaOn() ? '<a class="btn" href="#/manga" style="width:auto">📖 Манга открыта ›</a>' : ''}
      ${drStreak() ? `<div class="small">🔥 ${drStreak()} ${plural(drStreak(), 'день', 'дня', 'дней')} подряд</div>` : ''}
      ${drScoreHtml()}
      <div class="muted">Выучено ${learnt} из ${all.length}.${next && next > today() ? ' Следующие — ' + dateRu(next) + '.' : ''}</div>
      ${drMoreQ().length ? `<button class="btn ${drPassed() ? 'ghost' : ''}" data-act="dMore" style="width:auto">${drPassed() ? 'Ещё ' + drMoreQ().length : 'Ещё раз'} ›</button>` : ''}</section>
      <a class="btn ghost" href="#/write" style="align-self:flex-start;width:auto">Мои тексты</a></div>`;
  }
  const x = all.find(y => y.id === s.q[s.i]);
  if (!x) { s.i++; return VIEWS.drill(); }
  const P = wPat(x.pattern);
  if (!s.opts || s.optsFor !== x.id + ':' + s.i) { s.opts = shuffleArr([x.r].concat(drOpts(x))); s.optsFor = x.id + ':' + s.i; }
  const picked = s.picked, long = x.ctx.trim() === '___';
  return `<div class="page">${head}
    <div class="row"><span class="small muted grow">${esc(P.t)}</span><span class="pill">${s.i + 1} / ${s.q.length}</span></div>
    <section class="card stack" style="gap:16px">
      ${long ? '<div class="muted">Как правильно?</div>' : `<div class="dctx">${picked == null ? drCtx(x.ctx) : drCtx(x.ctx, x.r)}</div>`}
      <div class="dopts ${long ? 'col' : ''}">${s.opts.map((o, k) => `<button class="dopt ${picked == null ? '' : o === x.r ? 'right' : k === picked ? 'wrong' : 'off'}" data-act="dAns" data-k="${k}" ${picked == null ? '' : 'disabled'}>${esc(o)}</button>`).join('')}</div>
      ${picked == null ? '' : `<div class="stack" style="gap:6px">${P.rule ? `<div class="small">${esc(P.rule)}</div>` : ''}${x.mine ? `<div class="small muted">В рассказе было: «${esc(x.mine)}»</div>` : ''}</div>
        <button class="btn" data-act="dNext" style="align-self:flex-start;width:auto">Дальше ›</button>`}
    </section></div>`;
};
function shuffleArr(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// Разбор of one text: every mistake from the first draft, by kind, with the rule. Nothing to fix in the story.
VIEWS.wfix = r => {
  const row = wRow(r.a); if (!row) { location.hash = '#/write'; return null; }
  const d = wData(row), items = (D.drills || []).filter(x => x.text_id === row.id);
  const groups = {};
  items.forEach(x => (groups[x.pattern] = groups[x.pattern] || []).push(x));
  const keys = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length);
  return `<div class="page">${`<header class="head"><a class="icon-btn" href="#/write/${row.id}" aria-label="Назад">${ICON.back}</a><h1>Разбор</h1></header>`}
    <section class="stack"><h2 style="margin:0">«${esc(d.title || '')}»</h2><div class="muted">Рассказ остаётся таким, как ты его написал. А вот ошибки из него — по видам. Их можно потренировать в «Моих ошибках».</div></section>
    ${keys.map(k => { const P = wPat(k); return `<section class="card stack" style="gap:8px"><b>${esc(P.t)} · ${groups[k].length}</b>${P.rule ? `<div class="small muted">${esc(P.rule)}</div>` : ''}
      ${groups[k].map(x => x.ctx.trim() === '___' ? `<div class="wfixrow"><span class="wbad">${esc(x.mine)}</span><br><span class="wgood">${esc(x.r)}</span></div>`
        : `<div class="wfixrow">${x.mine ? `<span class="wbad">${esc(x.mine)}</span> → ` : ''}<span class="wgood">${esc(x.r)}</span><div class="small muted">${drCtx(x.ctx, x.r, 'wfixw')}</div></div>`).join('')}</section>`; }).join('')
    || '<div class="empty">Упражнений по этому тексту пока нет.</div>'}
    ${items.length ? '<a class="btn" href="#/drill" style="align-self:flex-start;width:auto">Тренироваться ›</a>' : ''}</div>`;
};

// ---- for parents: every text with all its versions (changes marked) and the feedback he got.
/** Word-level difference between two versions: removed words struck out, added ones green. */
function wDiff(a, b) {
  const A = String(a || '').split(/(\s+)/), B = String(b || '').split(/(\s+)/);
  const n = A.length, m = B.length;
  if (n * m > 400000) return esc(b);
  const L2 = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L2[i][j] = A[i] === B[j] ? L2[i + 1][j + 1] + 1 : Math.max(L2[i + 1][j], L2[i][j + 1]);
  let i = 0, j = 0, out = '';
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { out += esc(A[i]); i++; j++; }
    else if (j < m && (i >= n || L2[i][j + 1] >= L2[i + 1][j])) { out += /^\s+$/.test(B[j]) ? esc(B[j]) : `<ins>${esc(B[j])}</ins>`; j++; }
    else { out += /^\s+$/.test(A[i]) ? '' : `<del>${esc(A[i])}</del>`; i++; }
  }
  return out.replace(/\n/g, '<br>');
}
const W_KIND = { draft: 'Черновик', fix1: 'После подсказок', fix2: 'После второго прохода', final: 'Чистовик', struct: 'После абзацев', prespell: 'Перед проверкой слов' };
/** Parents: each part as first written → as left, the editor's notes and what he did with them, the book words he used. */
function wParParts(t, d) {
  return (d.parts || []).map((x, i) => { const P = t.parts[i] || {}; x = x || {};
    return `<div class="stack" style="gap:4px"><b class="small">Часть ${i + 1} · ${esc(P.t || '')}</b>
      <div class="wdiff">${x.first && x.first !== x.text ? wDiff(x.first, x.text) : esc(x.text || '—').replace(/\n/g, '<br>')}</div>
      ${x.strength ? `<div class="small">✓ ${esc(x.strength)}</div>` : ''}
      ${(x.notes || []).map((n, j) => { const r = (x.resp || [])[j] || (wHas(x.text, n.quote) ? '' : 'fixed'); return `<div class="small">${esc(n.type)}: «${esc(n.quote)}» — ${esc(n.note)} <span class="pill ${r === 'fixed' ? 'green' : ''}">${r === 'keep' ? 'оставил так' : r === 'fixed' ? 'исправил' : 'без ответа'}</span></div>`; }).join('')}
      <div class="small muted">Слова: ${(P.words || []).map(w => (wUsed(x.text, w) ? '✓ ' : '') + esc(w)).join(' · ') || '—'}</div></div>`; }).join('');
}
function writeParentHtml() {
  const rows = wRows();
  if (!wTasks().length) return '';
  const dr = D.drills || [], pats = {};
  dr.filter(x => x.text_id !== 'extra').forEach(x => { const p = pats[x.pattern] = pats[x.pattern] || { n: 0, learnt: 0, texts: {}, ex: [] }; p.n++; if (drLearnt(x)) p.learnt++; p.texts[x.text_id] = 1; if (p.ex.length < 3 && x.mine && x.ctx.trim() !== '___') p.ex.push(x); });
  const top = Object.keys(pats).sort((a, b) => pats[b].n - pats[a].n);
  return `<section class="stack" style="padding-top:18px;border-top:1px solid var(--line);gap:8px"><h2 style="margin:0">Мастерская</h2>
    ${rows.length ? rows.slice().reverse().map(r => { const d = wData(r), t = wTask(r.task) || {};
      return `<button class="card row" data-act="wPar" data-id="${r.id}" style="gap:12px;text-align:left"><div class="grow"><b>${esc(d.title || t.title || '')}</b>
        <div class="small muted">${esc(((t.gifts || [])[d.gift] || [])[0] || '')} · ${dateRu(r.started)} · ${r.status === 'done' ? 'готов, ' + num(r.words, 0) + ' слов' : r.status === 'reset' ? 'начато заново, остановился на шаге ' + wStepNo(wTask(r.task), num(r.step, 1)) : 'шаг ' + wStepNo(wTask(r.task), num(r.step, 1)) + ' из ' + wSteps(wTask(r.task))}</div></div><span class="pill">›</span></button>`; }).join('')
      : `<div class="small muted">Текстов пока нет. Первое задание откроется после «${esc((BOOKS[(wTasks()[0] || {}).book] || {}).short || '')}».</div>`}
    ${top.length ? `<div class="stack" style="gap:4px;margin-top:6px"><b>Мои ошибки: что выучено</b>${top.map(k => { const p = pats[k], nt = Object.keys(p.texts).length; return `<div class="small">${esc(wPat(k).t)} — выучено ${p.learnt} из ${p.n}${nt > 1 ? ' · в ' + nt + ' текстах' : ''}: <span class="muted">${p.ex.map(e => '«' + esc(e.mine) + '» → «' + esc(e.r) + '»').join(', ')}</span></div>`; }).join('')}</div>` : ''}
  </section>`;
}
VIEWS.wpar = r => {
  if (!UI.parentOk) { location.hash = '#/parent'; return null; }
  const row = wRow(r.a); if (!row) { location.hash = '#/parent'; return null; }
  const d = wData(row), t = wTask(row.task) || { questions: [], plan: [], gifts: [] }, g = t.gifts[d.gift] || ['', ''];
  const vs = d.versions || [];
  const r1 = d.r1 || {}, r2 = d.r2 || {};
  const box = (title, html) => `<section class="stack" style="gap:6px;padding-top:14px;border-top:1px solid var(--line)"><h3 style="margin:0">${title}</h3>${html}</section>`;
  return `<div class="page white full"><header class="head">${backBtn('parent')}<h1>${esc(d.title || t.title)}</h1></header>
    <div class="small muted">${esc(t.title)} · начат ${dateRu(row.started)} · ${row.status === 'done' ? 'готов ' + dateRu(row.updated) : 'шаг ' + wStepNo(t, num(row.step, 1)) + ' из ' + wSteps(t)}</div>
    ${row.status === 'done' ? `<div class="row wrap" style="gap:10px">${(D.drills || []).some(x => x.text_id === row.id) ? `<a class="btn ghost" href="#/wfix/${row.id}" style="width:auto">Разбор ошибок</a>` : ''}</div>` : ''}
    ${row.status === 'done' ? `<div class="row wrap" style="gap:10px"><button class="btn ghost" data-act="wShare" data-id="${row.id}" style="width:auto">Поделиться ссылкой</button>${d.share ? `<span class="small muted">Ссылка открыта.</span><button class="btn ghost small" data-act="wUnshare" data-id="${row.id}" style="width:auto">Закрыть ссылку</button>` : ''}</div>` : ''}
    ${box(t.parts ? 'Место' : 'Подарок', `<div><b>${esc(g[0])}</b> — ${esc(g[1])}</div>`)}
    ${box('Шаг 1 · ответы на вопросы', t.questions.map((q, i) => `<div><b class="small">${esc(q.q)}</b><div>${esc((d.ans || [])[i] || '—')} ${(d.ok || [])[i] ? `<span class="pill green">${(d.shown || [])[i] ? 'показан ответ' : num((d.tries || [])[i], 0) ? 'со 2-й попытки' : 'принято'}</span>` : ''}</div></div>`).join('')
      + ((d.checks || []).filter(c => Array.isArray(c.res)).length ? `<details><summary class="small muted">Все попытки и подсказки</summary>${d.checks.map(c => `<div class="small">${esc(c.at)}: ${Array.isArray(c.res) ? c.res.map((x, i) => (x.ok ? '✓' : '✗ «' + esc(x.hint) + '»') + ' ' + esc(c.ans[i] || '')).join(' | ') : 'проверка не работала'}</div>`).join('')}</details>` : ''))}
    ${t.parts ? box('Шаг 2 · по частям', wParParts(t, d)) + (d.sp && !d.sp.error ? box('Шаг 3 · проверка слов', `<div class="small">Подчёркнуто красным: ${(d.sp.spell || []).map(esc).join(', ') || '—'}</div>${(d.sp.grammar || []).map(x => `<div class="small">${esc(x.type)}: «${esc(x.quote)}» — ${esc(x.note || '')}</div>`).join('')}`) : '') : box('Шаг 2 · слова и план', `<div class="small">${(d.words || []).map(esc).join(', ') || '—'}</div>${t.plan.map((p, i) => `<div class="small"><b>${esc(p.t)}:</b> ${esc(i === 0 ? g.join(' — ') : (d.plan || [])[i] || '—')}</div>`).join('')}
      ${(d.planChecks || []).filter(c => c.res && c.res.q).map(c => `<div class="small muted">Вопрос к плану: ${esc(c.res.q)}</div>`).join('')}`)}
    ${vs.map((v, i) => box(`${W_KIND[v.k] || v.k} · ${wCount(v.text)} слов · <span class="small muted">${esc(String(v.at).replace('T', ' '))}</span>`,
      `<div class="wdiff">${i ? wDiff(vs[i - 1].text, v.text) : esc(v.text).replace(/\n/g, '<br>')}</div>`
      + (v.k === 'draft' && (r1.hints || r1.strength) ? `<div class="stack" style="gap:4px"><b class="small">Подсказки после черновика</b>${r1.strength ? `<div class="small">✓ ${esc(r1.strength)}</div>` : ''}${(r1.hints || []).map(h => `<div class="small">${esc(h.type)}: «${esc(h.quote)}» — ${esc(h.hint)}</div>`).join('')}${r1.question ? `<div class="small">? ${esc(r1.question)}</div>` : ''}</div>` : '')
      + (v.k === 'fix1' && (r2.fixes || r2.fixed) ? `<div class="stack" style="gap:4px"><b class="small">Второй проход</b>${(r2.fixed || []).length ? `<div class="small">Исправил сам: ${r2.fixed.map(esc).join(' · ')}</div>` : ''}${(r2.fixes || []).map(f => `<div class="small">${esc(f.type)}: «${esc(f.wrong)}» → «${esc(f.right)}» ${esc(f.why || '')}</div>`).join('')}</div>` : ''))).join('')}
    ${(d.errors || []).length ? box('Все ошибки черновика', d.errors.map(e => `<div class="small">${esc(e.type)}: «${esc(e.wrong)}» → «${esc(e.right)}»</div>`).join('')) : ''}
  </div>`;
};

// -------------------------------------------------------------- start ---

if ('serviceWorker' in navigator && location.protocol === 'https:' && !EN_HOME) navigator.serviceWorker.register('sw.js');

/* Updates: iPad home-screen apps are rarely really closed, so the app checks for a newer version itself
   whenever it is opened or comes back to the front. On the home screen it reloads at once; elsewhere
   (reading, a test, a check) it offers a button, so nothing he is doing is lost. */
async function hardReload() {
  try { const regs = await navigator.serviceWorker.getRegistrations(); await Promise.all(regs.map(r => r.unregister())); } catch (e) { /* ignore */ }
  try { const keys = await caches.keys(); await Promise.all(keys.map(k => caches.delete(k))); } catch (e) { /* ignore */ }
  location.reload();
}
async function checkUpdate() {
  if (IS_LOCAL || location.protocol !== 'https:') return;
  try {
    const txt = await (await fetch(ROOT + 'sw.js?t=' + Date.now(), { cache: 'no-store' })).text();
    const v = Number((txt.match(/polka-v(\d+)/) || [])[1] || 0);
    if (v <= APP_VERSION) return;
    const r = route().name;
    if (r === 'home' || r === 'library' || r === 'collection' || r === 'quests') return hardReload();
    if (!document.getElementById('updBar')) {
      const bar = document.createElement('button');
      bar.id = 'updBar'; bar.className = 'upd-bar'; bar.textContent = D && EN() ? 'Update available — tap to update' : 'Есть обновление — обновить';
      bar.onclick = hardReload;
      document.body.appendChild(bar);
    }
  } catch (e) { /* offline: try next time */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') UI.hiddenAt = Date.now();
  else {
    // The English profile locks again after 10 minutes away.
    if (D && EN() && yes(S().en_pin) && UI.enOk && UI.hiddenAt && Date.now() - UI.hiddenAt > 10 * 60e3) { UI.enOk = false; render(); }
    // Back after a while: fetch the library and progress again (new books appear without closing the app),
    // but never in the middle of reading, a check, a test or Блиц.
    if (UI.hiddenAt && Date.now() - UI.hiddenAt > 10 * 60e3 && ['home', 'library', 'collection', 'quests', 'me', 'shelf', 'book'].indexOf(route().name) > -1) load();
    checkUpdate();
  }
});
setTimeout(checkUpdate, 1500);
if (D && Object.keys(BOOKS).length) render();
load();
