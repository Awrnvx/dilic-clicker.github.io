'use strict';
/* ============================================================
   Админка работает ТОЛЬКО с реальной базой Firebase.
   Заглушек и демо-игроков нет: всё, что видно в панели, приходит из базы.
   Доступ к странице закрыт на уровне admin.html — скрипт подключается
   только для создателя (CREATOR_ID).

   ОБНОВЫ заданы списком ниже (UPDATES) - создавать их из админки нельзя.
   У обновы ровно три действия:
     - СИНХРО          : только с включённым таймером работ (в проде обнова выйдет у игроков по катсцене)
     - Включить обнову : включает сразу, без всяких анимаций
     - Убрать обнову   : скрывает всё (баннеры, декор, баннер ивента)
   Toggle нет. Катсцены в админке тоже нет - она живёт только в игре.
   ============================================================ */
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const clock = ms => {
  ms = Math.max(0, Math.round(ms / 1000));
  const d = Math.floor(ms / 86400), h = Math.floor(ms % 86400 / 3600), m = Math.floor(ms % 3600 / 60), s = ms % 60;
  return (d ? d + 'д ' : '') + (h || d ? h + ':' : '') + pad(m) + ':' + pad(s);
};
const dateStr = ts => new Date(ts).toLocaleString('ru-RU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmt = n => Math.round(n).toLocaleString('ru-RU');
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- ОБНОВЫ: список задаётся в коде ---------- */
/* Единственная обнова — Диликовый Хэллоуин. Ничего другого не добавляем. */
const UPDATES = [
  { id: 'halloween-2026', theme: 'halloween', title: 'Диликовый Хэллоуин 2026' }
];

/* ---------- темы экрана работ ---------- */
const SCREEN_THEMES = {
  classic: { name: 'Обычные', emoji: '🔧', decor: '⚙️★🔧' },
  halloween: { name: 'Хэллоуин', emoji: '🎃', decor: '🕸️🍬🕷️' }
};

/* ---------- admin UID ---------- */
/* Заглушек нет: uid берётся из firebase-config.js. Если SDK не загрузился —
   админка и так не подключится (guard в admin.html). */
const ADMIN_UID = (function () {
    try { return CREATOR_ID; } catch (e) {}
    try { return localStorage.getItem('userId') || ''; } catch (e) { return ''; }
})();

/* игроки подтягиваются из Firebase /users; до загрузки — пустой список */
let USERS_CACHE = [];

/* ---------- состояние ---------- */
const KEY = 'dilig_admin_preview_v5';
const DEFAULTS = {
  screens: { theme: 'classic', type: 'timer', endsAt: 0, startedAt: 0 },
  updates: UPDATES.map(u => ({ id: u.id, theme: u.theme, title: u.title, active: false, scheduled: false })),
  events: {
    halloween: { active: false, endsAt: 0, total: 7 * 864e5, goal: 1000000, paidTop: false },
    wheel: { active: false, endsAt: 0, total: 0, spinCost: 2500 }
  },
  memecoin: {
    enabled: false,
    price: 100,
    bank: 0,
    supply: 0,
    history: [],
    burnedAt: 0,
    burnCount: 0,
    updatedAt: 0
  },
  top: [],
  announcements: [],
  poll: null,
  bans: [],
  log: []
};
/* ============================================================
   FIREBASE-СЛОЙ. Единственная запись preview-админки живёт по пути
   /adminPreviewState — состояние экрана работ, обнов и демо-логов.
   Ивенты/копила/опросы/анонсы/баны/награды пишутся В РЕАЛЬНЫЕ узлы,
   которые читает игра (script.js): events/halloween, events/wheelEvent,
   polls/current, announcements, bans/<id>, users/<id>.
   ============================================================ */
const FS = {
  /* try/catch ловит ReferenceError от TDZ: если firebase-config.js не догрузился,
     const database остаётся необъявленным и typeof по нему бросает исключение. */
  db: (function () { try { return (typeof firebase !== 'undefined' && database) ? database : null; } catch (e) { return null; } })(),
  cacheKey: KEY + '_fbcache',
  ready: false,
  loadOk: false,
  connected: false,
  cacheGet() { try { return localStorage.getItem(this.cacheKey) || localStorage.getItem(KEY); } catch (e) { return null; } },
  cacheSet(json) { try { localStorage.setItem(this.cacheKey, json); } catch (e) {} },
  /* /adminPreviewState хранит ТОЛЬКО служебное (лог).
     Раньше сюда писался весь S, и при каждой перезагрузке страницы
     админка поднимала эту копию и обратно затирая реальные узлы:
     выключенная обнова, ивент или монета «сами» включались заново.
     Единственный источник правды теперь — реальные узлы игры. */
  async loadFromDb() {
    if (!this.db) { this.ready = true; return null; }
    const snap = await this.db.ref('adminPreviewState').once('value');
    const v = snap.val();
    this.ready = true;
    this.loadOk = true;
    if (v) { this.cacheSet(JSON.stringify(v)); return v; }
    const init = { log: [], _createdAt: Date.now() };
    await this.db.ref('adminPreviewState').set(init);
    this.cacheSet(JSON.stringify(init));
    return init;
  },
  push() {
    if (!this.db || !this.ready) return;
    const payload = { log: S.log, _savedAt: Date.now() };
    this.cacheSet(JSON.stringify(payload));
    this.db.ref('adminPreviewState').set(payload).catch(e => { console.warn('adminPreviewState write failed', e); noteWriteError('adminPreviewState', e); });
  }
};

let saveT = 0;
/* syncAll() пишется только после первого действия пользователя.
   Иначе открытие страницы админки на пустом S затирало бы живые узлы
   значениями из DEFAULTS. */
let syncArmed = false;
['pointerdown', 'keydown', 'input', 'change'].forEach((ev) => {
  document.addEventListener(ev, () => { syncArmed = true; }, { once: true, capture: true });
});
const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { FS.push(); if (syncArmed) syncAll(); }, 250); };

/* ---------- диагностика базы ----------
   Если правила Firebase закрывают запись, UI менялся бы «локально» и казалось,
   что админка работает. Поэтому каждая запись отмечает успех/отказ, а в хедере
   горит индикатор «база: ок / нет прав / нет SDK». */
let dbErrAt = 0, dbErrPath = '', dbOkAt = 0;
function noteWriteOk(path) {
  dbOkAt = Date.now();
  if (dbErrPath === path) dbErrPath = '';
  updateDbPill();
}
function noteWriteError(path, e) {
  dbErrAt = Date.now();
  dbErrPath = path;
  updateDbPill();
  const code = (e && (e.code || e.message)) || 'error';
  addLog('err', `Запись /${path} отклонена: ${code}`);
}
function updateDbPill() {
  const el = $('pillDb'), t = $('pillDbT');
  if (!el || !t) return;
  el.title = 'Подключение к Firebase';
  if (!FS.db) { el.className = 'currency bad hide-s'; t.textContent = 'база: нет SDK'; return; }
  if (!FS.connected) { el.className = 'currency wait hide-s'; t.textContent = 'база: соединение…'; return; }
  if (dbErrAt && dbErrAt > dbOkAt) {
    el.className = 'currency bad hide-s';
    t.textContent = 'база: нет прав';
    el.title = 'Последняя запись отклонена: /' + dbErrPath;
    return;
  }
  el.className = 'currency on hide-s';
  t.textContent = 'база: ок';
}

let S = JSON.parse(JSON.stringify(DEFAULTS));
function load() {
  try {
    const raw = JSON.parse(FS.cacheGet());
    if (raw && Array.isArray(raw.log)) return { log: raw.log };
  } catch (e) {}
  return null;
}
(function hydrate() {
  const extra = load();
  if (extra) S = Object.assign(S, extra);
})();

/* ============================================================
   ТОСТ / МОДАЛКА / ЛОГ
   ============================================================ */
let toastT = 0;
function toast(msg, tone) {
  const t = $('toast');
  t.className = 'toast show' + (tone ? ' ' + tone : '');
  t.textContent = msg;
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), 2600);
}
let modalCb = null;
function ask(title, body, okLabel, cb) {
  $('modalIn').innerHTML = `<h3>${title}</h3><p class="hint">${body}</p>
    <div class="row"><button class="btn xs ok" data-m="ok">${okLabel}</button><button class="btn xs" data-close>Отмена</button></div>`;
  modalCb = cb;
  $('modal').classList.add('on');
}
$('modal').addEventListener('click', e => {
  if (e.target === $('modal') || e.target.closest('[data-close]')) return $('modal').classList.remove('on');
  if (e.target.closest('[data-m="ok"]')) { $('modal').classList.remove('on'); if (modalCb) modalCb(); }
});

const LOGICON = { ok: '✔', warn: '⚠️', sync: '🔄', err: '⛔' };
function addLog(type, msg) {
  S.log.unshift({ t: Date.now(), type, msg });
  S.log = S.log.slice(0, 30);
  renderLog(); save();
}
function renderLog() {
  $('logBox').innerHTML = S.log.length
    ? S.log.map(l => `${LOGICON[l.type] || '•'} ${new Date(l.t).toLocaleTimeString('ru-RU')} ${esc(l.msg)}`).join('<br>')
    : 'пусто — действия появятся здесь';
}
/* btnLog обработчик ниже (после renderLog), здесь дубль убран */
$('logClear').addEventListener('click', () => { S.log = []; renderLog(); save(); });

/* ============================================================
   НАВИГАЦИЯ (хедер как в игре)
   ============================================================ */
function showView(name) {
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.dataset.view === name));
  document.querySelectorAll('.nav-btn[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  // График мем-коина рисуем только когда вкладка реально видима:
  // у скрытого canvas ширина нулевая.
  if (name === 'memecoin') setTimeout(renderMemecoin, 40);
}
$('navLinks').addEventListener('click', e => {
  const b = e.target.closest('.nav-btn[data-view]');
  if (b) showView(b.dataset.view);
});

/* ============================================================
   ПЛАВАЮЩИЕ СПИСКИ (портал в body)
   Карточки админки — это .lg с overflow: hidden, поэтому выпадашка
   внутри карточки обрезалась по её краю, а соседние поля рисовались
   поверх неё. Выносим список в body и позиционируем fixed по полю.
   ============================================================ */
function floatOpen(pop, anchor) {
  if (!pop || !anchor) return;
  if (!pop._home) { pop._home = pop.parentNode; pop._next = pop.nextSibling; }
  document.body.appendChild(pop);
  pop.classList.add('floating');
  floatPosition(pop, anchor);
  pop._anchor = anchor;
}

function floatPosition(pop, anchor) {
  const r = anchor.getBoundingClientRect();
  pop.style.position = 'fixed';
  pop.style.left = r.left + 'px';
  pop.style.width = r.width + 'px';
  pop.style.right = 'auto';
  pop.style.top = (r.bottom + 8) + 'px';
  // Не влезает вниз — раскрываем вверх
  const h = pop.offsetHeight || 260;
  const below = window.innerHeight - (r.bottom + 8);
  if (h > below && r.top - 8 > below) {
    pop.style.top = Math.max(8, r.top - 8 - h) + 'px';
  }
}

function floatClose(pop) {
  if (!pop || !pop.classList.contains('floating')) return;
  pop.classList.remove('floating');
  pop.style.position = '';
  pop.style.left = '';
  pop.style.top = '';
  pop.style.width = '';
  pop.style.right = '';
  pop._anchor = null;
  if (pop._home && pop.parentNode !== pop._home) {
    pop._home.insertBefore(pop, pop._next || null);
  }
}

/* При скролле/ресайзе списки закрываются — так они не «уезжают» от поля.
   Скролл внутри самого списка игнорируем. */
window.addEventListener('scroll', (e) => {
  const t = e.target;
  if (t && t.closest && t.closest('.plist.floating, .pop.floating')) return;
  document.querySelectorAll('.plist.floating, .pop.floating').forEach(floatClose);
}, true);
window.addEventListener('resize', () => {
  document.querySelectorAll('.plist.floating, .pop.floating').forEach(floatClose);
});

/* ============================================================
   СПИСКИ: выбор игрока (как в старой админке)
   ============================================================ */
const PICKER_LIMIT = 300;
function createUserPicker(o) {
  const picker = $(o.pickerId), search = $(o.searchId), hidden = $(o.hiddenId), list = $(o.listId), caret = $(o.caretId);
  let filtered = [], highlight = -1;

  function render() {
    const q = search.value.trim().toLowerCase();
    const selected = hidden.value;
    filtered = USERS_CACHE.filter(u => !q || u.name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q) || u.id.toLowerCase().includes(q));
    highlight = -1;
    if (!filtered.length) {
      list.innerHTML = '<div class="pempty">' + (USERS_CACHE.length ? 'Никого не нашли' : 'Игроки ещё не загружены из базы') + '</div>';
      return;
    }
    list.innerHTML = filtered.slice(0, PICKER_LIMIT).map((u, i) =>
      `<div class="popt${u.id === selected ? ' sel' : ''}" data-i="${i}"><span class="pn">${esc(u.name)}</span>${u.id === ADMIN_UID ? '<span class="crown">👑</span>' : ''}<span class="pid">${esc(u.id)}</span></div>`).join('')
      + (filtered.length > PICKER_LIMIT ? `<div class="pempty">Показаны первые ${PICKER_LIMIT} — уточните поиск</div>` : '');
  }
  function open() {
    closeAllPickers(picker);
    picker.classList.add('open');
    render();
    floatOpen(list, picker);
  }
  function close() {
    picker.classList.remove('open');
    floatClose(list);
    highlight = -1;
  }
  function pick(u) { hidden.value = u.id; search.value = u.name; close(); }
  function move(dir) {
    if (!picker.classList.contains('open')) return open();
    highlight = Math.max(-1, Math.min(filtered.length - 1, highlight + dir));
    list.querySelectorAll('.popt').forEach(el => el.classList.toggle('sel', +el.dataset.i === highlight));
    const cur = list.querySelector('.popt.sel');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }

  search.addEventListener('focus', e => { e.stopPropagation(); open(); });
  search.addEventListener('input', () => { hidden.value = ''; open(); });
  search.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); const u = filtered[highlight >= 0 ? highlight : 0]; if (u) pick(u); }
    else if (e.key === 'Escape') close();
  });
  if (caret) caret.addEventListener('click', e => { e.stopPropagation(); picker.classList.contains('open') ? close() : open(); });
  list.addEventListener('mousedown', e => {
    const row = e.target.closest('.popt');
    if (row) { e.preventDefault(); pick(filtered[+row.dataset.i]); }
  });
  document.addEventListener('click', e => {
    if (!picker.contains(e.target) && !list.contains(e.target)) close();
  });

  return {
    name: () => search.value.trim(),
    resolve() {
      const q = search.value.trim().toLowerCase();
      const pool = USERS_CACHE;
      const byId = pool.find(u => u.id === hidden.value);
      if (byId) return byId;
      return pool.find(u => u.name.toLowerCase() === q || u.username.toLowerCase() === q) || null;
    },
    reset() { hidden.value = ''; search.value = ''; close(); }
  };
}
function closeAllPickers(except) {
  document.querySelectorAll('.picker.open, .pick.open').forEach(p => {
    if (p === except) return;
    p.classList.remove('open');
    p.querySelectorAll('.plist, .pop').forEach(floatClose);
  });
  // Портал живёт в body: закрываем те списки, чей якорь уже закрыт
  document.querySelectorAll('body > .plist.floating, body > .pop.floating').forEach(pop => {
    const anchor = pop._anchor;
    if (!anchor || !anchor.classList.contains('open')) floatClose(pop);
  });
}

const rwPicker = createUserPicker({ pickerId: 'rewardPicker', searchId: 'rewardUserSearch', hiddenId: 'rewardUserId', listId: 'rewardList', caretId: 'rewardCaret' });
const bnPicker = createUserPicker({ pickerId: 'banPicker', searchId: 'banUserSearch', hiddenId: 'banUserId', listId: 'banList', caretId: 'banCaret' });
const unbPicker = createUserPicker({ pickerId: 'unbanPicker', searchId: 'unbanUserSearch', hiddenId: 'unbanUserId', listId: 'unbanList', caretId: 'unbanCaret' });
const clrPicker = createUserPicker({ pickerId: 'clearPicker', searchId: 'clearUserSearch', hiddenId: 'clearUserId', listId: 'clearList', caretId: 'clearCaret' });

/* стеклянный выпадашек вместо select (там системный скрол) */
function createGlassSelect(o) {
  const box = $(o.pickId), btn = $(o.pickId).querySelector('.pick-btn'), lbl = $(o.labelId), pop = $(o.popId);
  let value = o.options[0].v;
  function render() {
    pop.innerHTML = o.options.map(op =>
      `<div class="opt${op.v === value ? ' sel' : ''}" data-v="${op.v}">${op.e ? `<span>${op.e}</span>` : ''}<span>${esc(op.l)}</span></div>`).join('');
    const cur = o.options.find(x => x.v === value);
    lbl.textContent = (cur.e ? cur.e + ' ' : '') + cur.l;
  }
  function close() { box.classList.remove('open'); floatClose(pop); }
  btn.addEventListener('click', e => {
    e.stopPropagation();
    const wasOpen = box.classList.contains('open');
    closeAllPickers(box);
    if (!wasOpen) { box.classList.add('open'); render(); floatOpen(pop, box); }
  });
  pop.addEventListener('mousedown', e => {
    const op = e.target.closest('.opt');
    if (!op) return;
    e.preventDefault();
    value = op.dataset.v;
    close();
    render();
    if (o.onChange) o.onChange(value);
  });
  document.addEventListener('click', e => {
    if (!box.contains(e.target) && !pop.contains(e.target)) close();
  }, true);
  render();
  return { value: () => value, set: v => { value = v; render(); } };
}
const REWARD_OPTS = [{ v: 'dilicks', l: 'Дилики', e: '💎' }, { v: 'money', l: 'Деньги', e: '💰' }, { v: 'skin', l: 'Скин', e: '★' }];
const giveOpts = [{ v: 'dilicks', l: 'Дилики', e: '💎' }, { v: 'money', l: 'Деньги', e: '💰' }];
let rewardType = 'dilicks';
let giveAllType = 'dilicks';
createGlassSelect({ pickId: 'rewardTypePick', labelId: 'rewardTypeLbl', popId: 'rewardTypePop', options: REWARD_OPTS, onChange: v => rewardType = v });
createGlassSelect({ pickId: 'giveAllTypePick', labelId: 'giveAllTypeLbl', popId: 'giveAllTypePop', options: giveOpts, onChange: v => giveAllType = v });

/* ============================================================
   ОБНОВЫ: три кнопки и ничего лишнего
   ============================================================ */
const updDef = id => UPDATES.find(u => u.id === id);
const stateOf = id => S.updates.find(u => u.id === id);
const activeUpd = () => S.updates.find(u => u.active);
const screenRunning = () => S.screens.type === 'infinite' || S.screens.endsAt > Date.now();

function cardUpd(u) {
  const st = stateOf(u.id);
  const scr = SCREEN_THEMES[u.theme];
  const running = screenRunning();
  const whatIsNew = u.theme === 'halloween' ? 'баннеры, декор вкладок, хэллоуинская тема колеса, конфетный бонус, плашка ивента' : 'обычные баннеры';

  return `<div class="lg up ${st.active ? 'on-card' : 'off-card'}">
    <div class="up-head">
      <div class="up-ic">${scr.emoji}</div>
      <div class="up-tt"><div class="t1">${esc(u.title)}</div>
        <div class="t2"><span class="tag hal">${scr.name}</span><span class="pill ${st.active ? 'good' : st.scheduled ? 'warn' : 'off'}">${st.active ? 'в игре' : st.scheduled ? 'запланирована' : 'скрыта'}</span></div></div>
    </div>
    <p class="hint">Появится у игроков: <b>${whatIsNew}</b></p>
    <div class="up-actions">
      <button class="btn xs solid" data-act="sync" data-id="${u.id}">🔄 СИНХРО</button>
      ${st.active
        ? `<button class="btn xs danger" data-act="remove" data-id="${u.id}">⏹ Убрать обнову</button>`
        : `<button class="btn xs ok" data-act="enable" data-id="${u.id}">✔ Включить обнову</button>`}
      <span class="hint" style="margin-left:auto">${st.scheduled ? 'запланирована: катсцена пойдёт, когда таймер закончится' : (st.active ? 'обнова видна игрокам' : 'скрыта — в игре нет ничего из этой обновы')}</span>
    </div>
  </div>`;
}

function renderUpd() {
  $('updList').innerHTML = UPDATES.map(cardUpd).join('');
  renderMirror();
}

$('updList').addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = b.dataset.id;
  const act = b.dataset.act;

  if (act === 'sync') {
    const def = updDef(id), stS = stateOf(id);
    if (!screenRunning()) { toast('Сначала включи экран работ — СИНХРО привязывает обнову к концу таймера', 'warn'); return; }
    if (S.screens.type === 'infinite') { toast('Бесконечные техработы: у них нет конца таймера, включай обнову кнопкой', 'warn'); return; }
    if (S.screens.theme !== def.theme) { toast(`Нужен экран темы «${SCREEN_THEMES[def.theme].name}» — сейчас «${SCREEN_THEMES[S.screens.theme].name}»`, 'warn'); return; }
    scheduleSync(id);
  syncUpdateState();
  } else if (act === 'enable') {
    enableUpdate(id);
  } else if (act === 'remove') {
    const st = stateOf(id);
    st.active = false;
    addLog('warn', `«${updDef(id).title}» убрана: баннеры, декор и баннер ивента скрыты у игроков`);
    syncUpdateState();
    renderAll();
  }
});

/* «Включить обнову» — сразу, без катсцены и без всяких таймеров */
function enableUpdate(id) {
  S.updates.forEach(x => { x.active = false; x.scheduled = false; });
  const st = stateOf(id);
  st.active = true;
  addLog('ok', `«${updDef(id).title}» включена сразу — у всех появится без анимаций`);
  syncUpdateState();
  renderAll();
}

/* СИНХРО — обнова ПЛАНИРУЕТСЯ к концу текущего таймера. Таймер продолжает идти!
   Катсцена у игроков стартует только когда таймер сам закончится (см. tick). */
function scheduleSync(id) {
  const st = stateOf(id);
  st.scheduled = true;
  st.active = false;
  const t = S.screens.type === 'infinite' ? null : Math.max(0, S.screens.endsAt - Date.now());
  addLog('sync', `СИНХРО: «${updDef(id).title}» привязана к экрану работ (${t == null ? 'бесконечные работы — ждётmanual-выключения' : 'катсцена пройдёт через ' + clock(t * 1000)})`);
  toast('Обнова запланирована: катсцена начнётся, когда таймер закончится', 'ok');
  renderAll();
}

/* момент истины: таймер экрана закончился → запланированная обнова выходит по катсцене */
function fireScheduled() {
  const idx = S.updates.findIndex(u => u.scheduled);
  if (idx < 0) return false;
  const u = S.updates[idx];
  u.scheduled = false;
  u.active = true;
  addLog('sync', `⏱ Таймер закончился → «${updDef(u.id).title}» вышла из работ: у игроков началась КАТСКАЦЕНА появления`);
  toast(`Катсцена: ${updDef(u.id).title}`, 'ok');
  syncUpdateState();
  return true;
}

/* updateState — витрина обновы. Игра показывает хэллоуин-контент ТОЛЬКО
   когда activeId непустой. scheduledId = «ждёт конца таймера» — в игре ничего
   не появляется пока таймер сам не закончится. */
function syncUpdateState() {
  if (!FS.db) return;
  const act = S.updates.find(u => u.active);
  const sch = S.updates.find(u => u.scheduled);
  const body = {
    activeId: act ? act.id : null,
    activeTheme: act ? act.theme : null,
    scheduledId: sch ? sch.id : null,
    scheduledTheme: sch ? sch.theme : null,
    screenTheme: S.screens.theme,
    updatedAt: Date.now()
  };
  const key = jkey({
    activeId: body.activeId, activeTheme: body.activeTheme,
    scheduledId: body.scheduledId, scheduledTheme: body.scheduledTheme,
    screenTheme: body.screenTheme
  });
  if (key === lastPush.us) return;
  lastPush.us = key;
  FS.db.ref('updateState').set(body)
    .then(() => noteWriteOk('updateState'))
    .catch(e => { console.warn('updateState write failed', e); noteWriteError('updateState', e); });
}
function renderMirror() {
  const now = Date.now(), u = activeUpd(), hw = S.events.halloween, wh = S.events.wheel;
  const work = screenRunning();
  const tiles = [
    ['обнова у игроков', u ? SCREEN_THEMES[u.theme].emoji + ' ' + u.title : 'нет', u ? 'баннеры и декор показаны' : 'витрина пустая', u ? 'gold' : ''],
    ['экран работ', work ? (S.screens.type === 'infinite' ? 'идут ∞' : clock(S.screens.endsAt - now)) : 'выключен', 'тема: ' + SCREEN_THEMES[S.screens.theme].name, work ? 'bad' : 'good'],
    ['хэллоуин', hw.active ? 'активен' : 'остановлен', hw.active ? clock(Math.max(0, hw.endsAt - now)) + ' до конца' : 'запуск кнопкой', hw.active ? 'good' : ''],
    ['колесо', wh.active ? 'активно' : 'остановлено', fmt(wh.spinCost) + ' диликов за крутку', wh.active ? 'good' : '']
  ];
  $('sysMirror').innerHTML = tiles.map(([n, v, s, tone]) =>
    `<div class="lg tile ${tone}"><div class="t-n">${n}</div><div class="t-v">${v}</div><div class="t-s">${s}</div></div>`).join('');
}

/* ============================================================
   ЭКРАНЫ РАБОТ
   ============================================================ */
function renderScreens() {
  const sc = S.screens, now = Date.now();
  document.querySelectorAll('#themeRow [data-theme]').forEach(b => b.classList.toggle('sel', b.dataset.theme === sc.theme));
  $('themeName').textContent = SCREEN_THEMES[sc.theme].name;
  const work = screenRunning();
  $('scrLeft').textContent = sc.type === 'infinite' ? '∞' : work ? clock(sc.endsAt - now) : '—';
  const total = Math.max(1, (sc.endsAt || 0) - (sc.startedAt || 0));
  $('scrBar').style.width = sc.type === 'infinite' ? '100%' : work ? Math.min(100, Math.max(2, (sc.endsAt - now) / total * 100)) + '%' : '0%';
}
$('themeRow').addEventListener('click', e => {
  const b = e.target.closest('[data-theme]');
  if (!b) return;
  S.screens.theme = b.dataset.theme;
  addLog('ok', `Тема экрана работ: ${SCREEN_THEMES[b.dataset.theme].name}`);
  renderAll();
});
$('scrInfOn').addEventListener('click', () => { S.screens.type = 'infinite'; S.screens.fired = false; addLog('warn', 'Бесконечные техработы включены'); renderAll(); });
$('scrInfOff').addEventListener('click', () => { S.screens.type = 'timer'; S.screens.startedAt = 0; S.screens.endsAt = 0; addLog('ok', 'Техработы сняты — игра открыта'); renderAll(); });
$('scrPresets').addEventListener('click', e => {
  const c = e.target.closest('.chip');
  if (!c) return;
  $('scrSec').value = c.dataset.s;
  $('scrPresets').querySelectorAll('.chip').forEach(x => x.classList.remove('active'));
  c.classList.add('active');
});
$('scrTimerOn').addEventListener('click', () => {
  const sec = Math.max(1, +$('scrSec').value || 60);
  S.screens.type = 'timer';
  S.screens.startedAt = Date.now();
  S.screens.endsAt = Date.now() + sec * 1000;
  S.screens.fired = false;
  addLog('sync', `Экран работ на ${clock(sec * 1000)} — потом жми СИНХРО в «Обновах»`);
  toast('Экран включён. Когда таймер кончится — нажми СИНХРО в «Обновах»', 'ok');
  renderAll();
});

/* ============================================================
   ИВЕНТЫ: хэллоуин + колесо
   ============================================================ */

function renderEvents() {
  const now = Date.now(), hw = S.events.halloween, wh = S.events.wheel;
  const anyOn = hw.active || wh.active;
  $('evState').className = 'currency' + (anyOn ? ' on' : '');
  $('evStateT').textContent = anyOn
    ? [hw.active ? '🎃 хэллоуин' : null, wh.active ? '🎡 колесо' : null].filter(Boolean).join(' + ')
    : 'ивентов нет';

  $('evLeft').textContent = hw.active ? clock(Math.max(0, hw.endsAt - now)) : 'стоп';
  $('evBar').style.width = hw.active ? Math.min(100, Math.max(2, (hw.endsAt - now) / Math.max(1, hw.total) * 100)) + '%' : '0%';

  // Копилка — реальное значение из events/halloween/totalPool (не сумма топа)
  const pool = Number(S.pool) || 0;
  $('evPoolVal').textContent = fmt(pool) + ' 🍬';
  $('evGoalVal').textContent = fmt(hw.goal);
  $('evPoolBar').style.width = Math.min(100, hw.goal ? pool / hw.goal * 100 : 0) + '%';
  $('halloweenGoalInput').value = hw.goal;

  $('topList').innerHTML = S.top.length ? S.top.slice().sort((a, b) => b.v - a.v).map((p, i) =>
    `<div class="top-li"><span class="r">${['🥇', '', '🥉'][i] || i + 1}</span><span class="n">${esc(p.n)}${p.id === ADMIN_UID ? ' 👑' : ''}</span><span class="v">${fmt(p.v)}</span></div>`).join('')
    : '<div class="empty">Пока нет участников</div>';

  $('halloweenTopPaidInfo').textContent = hw.paidTop ? '✔ Награды топ-3 уже выданы' : 'Награды ещё не выданы';

  $('whLeft').textContent = wh.active ? clock(Math.max(0, wh.endsAt - now)) : 'стоп';
  $('whBar').style.width = wh.active ? Math.min(100, Math.max(2, (wh.endsAt - now) / Math.max(1, wh.total) * 100)) + '%' : '0%';
  $('spinCostNow').textContent = fmt(wh.spinCost);

  $('tileHw').className = 'lg tile ' + (hw.active ? 'good' : '');
  $('tileHw').querySelector('.t-v').textContent = hw.active ? 'активен' : 'остановлен';
  $('tileWh').className = 'lg tile ' + (wh.active ? 'good' : '');
  $('tileWh').querySelector('.t-v').textContent = wh.active ? 'активно' : 'остановлено';
}

$('evStart').addEventListener('click', () => {
  const days = Math.max(1, +$('evDays').value || 7);
  const hw = S.events.halloween;
  hw.active = true; hw.total = days * 864e5; hw.endsAt = Date.now() + hw.total;
  addLog('ok', `Хэллоуин запущен на ${days} д`);
  renderAll();
});
$('evStop').addEventListener('click', () => { S.events.halloween.active = false; addLog('warn', 'Хэллоуин остановлен'); renderAll(); });
$('evPresets').addEventListener('click', e => {
  const c = e.target.closest('.chip');
  if (!c) return;
  $('evDays').value = c.dataset.d;
  $('evPresets').querySelectorAll('.chip').forEach(x => x.classList.remove('active'));
  c.classList.add('active');
});
$('setHalloweenGoalBtn').addEventListener('click', () => {
  const v = Math.max(1, +$('halloweenGoalInput').value || 0);
  if (!v) return toast('Укажи цель', 'warn');
  S.events.halloween.goal = v;
  addLog('ok', `Цель копилки: ${fmt(v)}`);
  renderAll();
});
/* ---------- копилка: реальный узел events/halloween/totalPool ---------- */
function poolDelta(sign) {
  const v = Math.max(0, +$('poolAmount').value || 0) * sign;
  if (!v) return toast('Укажи количество', 'warn');
  if (!FS.db) { S.top.forEach(() => {}); addLog('warn', 'Копилка: только локально'); return toast('Firebase недоступен', 'warn'); }
  dbTx('events/halloween/totalPool', cur => Math.max(0, (Number(cur) || 0) + v))
    .then(ok => ok && addLog('ok', `Копилка ${v > 0 ? '+' : ''}${fmt(v)} → /events/halloween/totalPool`));
}
$('addPoolBtn').addEventListener('click', () => poolDelta(1));
$('removePoolBtn').addEventListener('click', () => poolDelta(-1));
$('resetPoolBtn').addEventListener('click', () => ask('Сбросить копилку?', 'Конфеты в <span class="cmd">events/halloween/totalPool</span> станут 0.', 'Сбросить', () => {
  dbSet('events/halloween/totalPool', 0, 'Копилка обнулена');
}));

/* ---------- топ: читается из users/<id>/halloweenContribution ---------- */
function readTop() {
  if (!FS.db) { renderEvents(); return toast('Firebase недоступен — топ не загружен', 'warn'); }
  toast('Загружаю топ из базы...', 'ok');
  FS.db.ref('users').once('value').then(snap => {
    const v = snap.val() || {};
    const rows = Object.keys(v).map(id => ({
      id,
      n: (v[id].settings && v[id].settings.displayName) || v[id].username || id,
      v: Number(v[id].halloweenContribution) || 0
    })).filter(r => r.v > 0).sort((a, b) => b.v - a.v).slice(0, 10);
    S.top = rows;
    renderEvents();
    addLog('ok', `Топ ивента: ${rows.length} игроков из базы`);
  }).catch(e => { console.warn(e); addLog('err', 'Топ не загружен: нет прав на чтение /users'); toast('Не удалось прочитать топ', 'err'); });
}
$('loadTopBtn').addEventListener('click', readTop);

/* ---------- награды топ-3 ---------- */
const HW_PRIZES = [
  { money: 1000000, dilicks: 100000 },
  { money: 500000, dilicks: 50000 },
  { money: 250000, dilicks: 25000 }
];
$('payHalloweenTopBtn').addEventListener('click', () => {
  if (!FS.db) return toast('Firebase недоступен', 'warn');
  if (!S.top.length) return toast('Сначала загрузи топ', 'warn');
  FS.db.ref('events/halloween/topRewardsPaid').once('value').then(snap => {
    if (snap.val() === true) return toast('Награды уже выданы', 'warn');
    ask('Выдать награды топ-3?',
      '🥇 1 000 000 монет + 100 000 диликов · 🥈 500 000 + 50 000 · 🥉 250 000 + 25 000<br>Флаг <span class="cmd">topRewardsPaid</span> защитит от повтора.', 'Выдать', () => {
        const winners = S.top.slice(0, 3);
        Promise.all(winners.flatMap((w, i) => [
          FS.db.ref('users/' + w.id + '/money').transaction(cur => (Number(cur) || 0) + HW_PRIZES[i].money),
          FS.db.ref('users/' + w.id + '/dilicks').transaction(cur => (Number(cur) || 0) + HW_PRIZES[i].dilicks)
        ])).then(() => {
          FS.db.ref('events/halloween/topRewardsPaid').set(true);
          S.events.halloween.paidTop = true;
          addLog('ok', `Награды выданы: ${winners.map(w => w.n).join(', ')}`);
          toast('Награды топ-3 выданы', 'ok');
          renderAll();
        }).catch(e => { console.warn(e); addLog('err', 'Выдача наград не удалась'); toast('Ошибка выдачи', 'err'); });
      });
  }).catch(e => { console.warn(e); toast('Не удалось проверить флаг выдачи', 'err'); });
});

/* ---------- очистки ---------- */
$('clearUraganTopBtn').addEventListener('click', () => ask('Очистить весь топ?', 'Обнулит <span class="cmd">halloweenContribution</span> всем игрокам из топа и копилку. Необратимо.', 'Очистить', () => {
  if (!FS.db) return toast('Firebase недоступен', 'warn');
  const ids = S.top.map(p => p.id);
  if (!ids.length) return toast('Топ пуст — сначала загрузи его', 'warn');
  Promise.all(ids.map(id => FS.db.ref('users/' + id + '/halloweenContribution').remove()))
    .then(() => FS.db.ref('events/halloween/totalPool').set(0))
    .then(() => { S.top = []; renderAll(); addLog('warn', `Топ очищен: ${ids.length} игроков`); toast('Топ очищен', 'warn'); })
    .catch(e => { console.warn(e); addLog('err', 'Очистка топа не удалась'); });
}));
$('clearAdminBtn').addEventListener('click', () => ask('Очистить админа?', 'Обнулит конфеты администратора.', 'Очистить', () => {
  dbRemove('users/' + ADMIN_UID + '/halloweenContribution', 'Счёт админа очищен').then(() => readTop());
}));
$('clearPlayerBtn').addEventListener('click', () => {
  const u = clrPicker.resolve();
  if (!u) return toast('Выбери игрока из списка', 'warn');
  ask(`Обнулить конфеты: ${esc(u.name)}?`, `ID: <span class="cmd">${esc(u.id)}</span>`, 'Очистить', () => {
    dbRemove('users/' + u.id + '/halloweenContribution', `Счёт очищен: ${u.name}`).then(() => {
      clrPicker.reset(); readTop();
    });
  });
});

$('startWheelEventBtn').addEventListener('click', () => {
  const days = Math.max(1, +$('wheelDays').value || 150);
  const wh = S.events.wheel;
  wh.active = true; wh.total = days * 864e5; wh.endsAt = Date.now() + wh.total;
  addLog('ok', `Колесо запущено на ${days} д`);
  renderAll();
});
$('stopWheelEventBtn').addEventListener('click', () => { S.events.wheel.active = false; addLog('warn', 'Колесо остановлено'); renderAll(); });
$('wheelPresets').addEventListener('click', e => {
  const c = e.target.closest('.chip');
  if (!c) return;
  $('wheelDays').value = c.dataset.d;
  $('wheelPresets').querySelectorAll('.chip').forEach(x => x.classList.remove('active'));
  c.classList.add('active');
});
$('setSpinCostBtn').addEventListener('click', () => {
  const v = Math.max(1, +$('spinCostInput').value || 0);
  if (!v) return toast('Укажи стоимость', 'warn');
  S.events.wheel.spinCost = v;
  addLog('ok', `Цена крутки колеса: ${fmt(v)} диликов`);
  renderAll();
});

/* ============================================================
   МЕМ-КОИН
   ============================================================ */
function mcNorm(v) {
  if (!v || typeof v !== 'object') return {};
  let hist = [];
  if (Array.isArray(v.history)) hist = v.history;
  else if (v.history && typeof v.history === 'object') hist = Object.values(v.history);
  hist = hist.map((p) => ({
    t: Number(p && p.t) || 0,
    p: Math.max(0, Math.floor(Number(p && p.p) || 0)),
    v: Math.max(0, Math.floor(Number(p && p.v) || 0))
  }))
    .filter((p) => p.p > 0).sort((a, b) => a.t - b.t).slice(-80);
  return {
    enabled: v.enabled === true,
    price: Math.max(0, Math.floor(Number(v.price) || 0)),
    bank: Math.max(0, Math.floor(Number(v.bank) || 0)),
    supply: Math.max(0, Math.floor(Number(v.supply) || 0)),
    history: hist,
    burnedAt: Number(v.burnedAt) || 0,
    burnCount: Number(v.burnCount) || 0,
    updatedAt: Number(v.updatedAt) || 0
  };
}

function mcPushHist(history, price) {
  let arr = Array.isArray(history) ? history.slice()
    : (history && typeof history === 'object' ? Object.values(history) : []);
  arr = arr.map((p) => ({
    t: Number(p && p.t) || 0,
    p: Math.max(0, Math.floor(Number(p && p.p) || 0)),
    v: Math.max(0, Math.floor(Number(p && p.v) || 0))
  }))
    .filter((p) => p.p > 0).sort((a, b) => a.t - b.t);
  const last = arr[arr.length - 1];
  const now = Date.now();
  if (!last || last.p !== price || now - last.t > 5 * 60 * 1000) arr.push({ t: now, p: price, v: 0 });
  return arr.slice(-80);
}

function mcCap(m) {
  return Math.max(0, Math.floor(Number(m.price) || 0)) * Math.max(0, Math.floor(Number(m.supply) || 0));
}

function renderMemecoin() {
  const m = S.memecoin || DEFAULTS.memecoin;
  const on = !!m.enabled;
  const price = Math.max(0, Math.floor(Number(m.price) || 0));
  const bank = Math.max(0, Math.floor(Number(m.bank) || 0));
  const supply = Math.max(0, Math.floor(Number(m.supply) || 0));
  const cap = mcCap(m);

  $('mcAdminState').className = 'currency ' + (on ? 'on' : 'bad');
  $('mcAdminStateT').textContent = on ? 'монета включена' : 'монета закрыта';
  $('ncMc').className = 'nav-count ' + (on ? '' : 'off');
  $('ncMc').textContent = on ? 'вкл' : 'выкл';

  $('mcAdminPrice').textContent = price ? fmt(price) : '—';
  $('mcAdminBank').textContent = fmt(bank);
  $('mcAdminSupply').textContent = fmt(supply);
  $('mcAdminCap').textContent = fmt(cap);
  $('mcAdminBurn').textContent = m.burnedAt ? dateStr(m.burnedAt) : 'не сжигали';

  $('mcEnableBtn').disabled = on;
  $('mcDisableBtn').disabled = !on;
  if (document.activeElement !== $('mcPriceInput')) $('mcPriceInput').value = price || '';

  renderAdminMemecoinChart();
}

/* Свечной график как на бирже. Если CDN lightweight-charts недоступен —
   рисуем простую линию на canvas, чтобы вкладка не осталась пустой. */
let adminMcChart = null, adminMcCandles = null, adminMcVolume = null, adminMcSig = '', adminMcCount = -1;

function mcBuildCandles(history, fallbackPrice) {
  let pts = (Array.isArray(history) ? history : [])
    .map((p) => ({
      t: Number(p && p.t) || 0,
      p: Math.max(1, Math.floor(Number(p && p.p) || 0)),
      v: Math.max(0, Math.floor(Number(p && p.v) || 0))
    }))
    .filter((p) => p.p > 0)
    .sort((a, b) => a.t - b.t);
  if (!pts.length) {
    const price = Math.max(1, Math.floor(Number(fallbackPrice) || 1));
    pts = [{ t: Date.now(), p: price, v: 0 }];
  }
  const candles = [], volumes = [];
  let prevPrice = null;
  for (const pt of pts) {
    const time = Math.max(1, Math.floor(pt.t / 1000));
    const open = prevPrice == null ? pt.p : prevPrice;
    const close = pt.p;
    const last = candles[candles.length - 1];
    if (last && last.time === time) {
      last.close = close;
      last.high = Math.max(last.high, open, close);
      last.low = Math.min(last.low, open, close);
      if (volumes.length) volumes[volumes.length - 1].value += pt.v;
    } else {
      candles.push({ time, open, high: Math.max(open, close), low: Math.min(open, close), close });
      volumes.push({ time, value: pt.v, color: close >= open ? 'rgba(14,203,129,0.45)' : 'rgba(246,70,93,0.45)' });
    }
    prevPrice = close;
  }
  return { candles, volumes };
}

function renderAdminMemecoinChart() {
  const mount = $('mcAdminChart');
  if (!mount) return;
  const m = S.memecoin || DEFAULTS.memecoin;
  if (typeof LightweightCharts !== 'undefined' && LightweightCharts.createChart) {
    const w = mount.clientWidth, h = mount.clientHeight;
    if (!w || !h) return;   // вкладка скрыта
    if (adminMcChart) {
      adminMcChart.applyOptions({ width: w, height: h });
    } else {
      mount.innerHTML = '';
      adminMcChart = LightweightCharts.createChart(mount, {
        width: w, height: h,
        layout: { background: { type: 'solid', color: 'transparent' }, textColor: 'rgba(255,255,255,.55)' },
        grid: { vertLines: { color: 'rgba(255,255,255,.06)' }, horzLines: { color: 'rgba(255,255,255,.06)' } },
        crosshair: {
          mode: LightweightCharts.CrosshairMode.Normal,
          vertLine: { color: 'rgba(255,215,0,.4)', labelBackgroundColor: '#ffd700' },
          horzLine: { color: 'rgba(255,215,0,.4)', labelBackgroundColor: '#ffd700' }
        },
        rightPriceScale: { borderColor: 'rgba(255,255,255,.1)', scaleMargins: { top: 0.1, bottom: 0.2 } },
        timeScale: { borderColor: 'rgba(255,255,255,.1)', timeVisible: true, secondsVisible: true },
        watermark: { visible: true, fontSize: 40, horzAlign: 'center', vertAlign: 'center', color: 'rgba(255,255,255,0.03)', text: 'DMC' },
        localization: { priceFormatter: (p) => fmt(Math.round(p)) }
      });
      adminMcCandles = adminMcChart.addCandlestickSeries({
        upColor: '#0ECB81', downColor: '#F6465D', borderVisible: false,
        wickUpColor: '#0ECB81', wickDownColor: '#F6465D',
        priceFormat: { type: 'price', precision: 0, minMove: 1 }
      });
      adminMcVolume = adminMcChart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: '' });
      adminMcVolume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    }
    const { candles, volumes } = mcBuildCandles(m.history, m.price);
    const sig = candles.length + ':' + (candles.length ? candles[candles.length - 1].close : 0);
    if (sig !== adminMcSig) {
      adminMcSig = sig;
      adminMcCandles.setData(candles);
      adminMcVolume.setData(volumes);
      if (adminMcCount !== candles.length) { adminMcChart.timeScale().fitContent(); adminMcCount = candles.length; }
    }
    return;
  }
  drawAdminMemecoinFallback(mount, m);
}

function drawAdminMemecoinFallback(mount, m) {
  let canvas = mount.querySelector('canvas.mc-fallback');
  if (!canvas) {
    mount.innerHTML = '';
    canvas = document.createElement('canvas');
    canvas.className = 'mc-fallback';
    mount.appendChild(canvas);
  }
  const rect = mount.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.floor(rect.width), H = Math.floor(rect.height);
  const pxW = W * dpr, pxH = H * dpr;
  if (canvas.width !== pxW || canvas.height !== pxH) { canvas.width = pxW; canvas.height = pxH; }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  let pts = (m.history || []).map((p) => ({ t: p.t, p: Math.max(1, Math.floor(p.p)) }));
  if (!pts.length) {
    const current = Math.max(1, Math.floor(m.price || 1));
    pts = [{ t: Date.now() - 1, p: current }, { t: Date.now(), p: current }];
  }
  if (pts.length === 1) pts = [pts[0], { t: pts[0].t + 1, p: pts[0].p }];

  const pad = { l: 46, r: 16, t: 18, b: 24 };
  const plotW = Math.max(1, W - pad.l - pad.r);
  const plotH = Math.max(1, H - pad.t - pad.b);
  let minP = Math.min(...pts.map((p) => p.p));
  let maxP = Math.max(...pts.map((p) => p.p));
  if (minP === maxP) { const sp = Math.max(1, Math.round(minP * 0.04)); minP = Math.max(0, minP - sp); maxP = maxP + sp; }
  const range = Math.max(1, maxP - minP);
  const xAt = (i) => pad.l + (pts.length <= 1 ? 0 : (i / (pts.length - 1)) * plotW);
  const yAt = (p) => pad.t + (1 - (p - minP) / range) * plotH;

  ctx.lineWidth = 1;
  ctx.font = '10px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 3; i++) {
    const y = pad.t + (plotH / 3) * i;
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    const val = Math.round(maxP - (range / 3) * i);
    ctx.fillStyle = 'rgba(255,255,255,0.34)';
    ctx.textAlign = 'right';
    ctx.fillText(fmt(val), pad.l - 8, y);
  }

  const grad = ctx.createLinearGradient(0, pad.t, 0, H - pad.b);
  grad.addColorStop(0, 'rgba(255, 215, 0, 0.20)'); grad.addColorStop(1, 'rgba(255, 215, 0, 0)');
  ctx.beginPath();
  ctx.moveTo(xAt(0), yAt(pts[0].p));
  for (let i = 1; i < pts.length; i++) ctx.lineTo(xAt(i), yAt(pts[i].p));
  ctx.lineTo(xAt(pts.length - 1), H - pad.b);
  ctx.lineTo(xAt(0), H - pad.b);
  ctx.closePath(); ctx.fillStyle = grad; ctx.fill();

  ctx.beginPath();
  ctx.moveTo(xAt(0), yAt(pts[0].p));
  for (let i = 1; i < pts.length; i++) ctx.lineTo(xAt(i), yAt(pts[i].p));
  ctx.strokeStyle = '#ffd700'; ctx.lineWidth = 2; ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(255, 215, 0, 0.65)'; ctx.shadowBlur = 10;
  ctx.stroke(); ctx.shadowBlur = 0;

  const lx = xAt(pts.length - 1), ly = yAt(pts[pts.length - 1].p);
  ctx.beginPath(); ctx.arc(lx, ly, 4, 0, Math.PI * 2); ctx.fillStyle = '#ffd700'; ctx.fill();
  ctx.beginPath(); ctx.arc(lx, ly, 7, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 215, 0, 0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
}

window.addEventListener('resize', () => {
  const view = document.querySelector('.view[data-view="memecoin"]');
  if (view && view.classList.contains('active')) renderAdminMemecoinChart();
}, { passive: true });

/* ------------------------------------------------------------
   ЗАПИСЬ МЕМ-КОИНА С ЗАПАСНЫМИ ПУТЯМИ
   Новый узел /memecoin может быть закрыт правилами Firebase —
   тогда запись уходит в /events/memecoin, а если и он закрыт —
   в /adminPreviewState/memecoin. Игра читает все три пути и берёт
   запись с самым свежим updatedAt, поэтому монета включится в любом случае.
   ------------------------------------------------------------ */
const MC_PATHS = ['memecoin', 'events/memecoin'];
let mcActivePath = null;

function mcWrite(patch, note) {
  if (!FS.db) return Promise.resolve(false);
  const tryPath = (i) => {
    if (i >= MC_PATHS.length) return Promise.reject(new Error('нет доступного пути для записи'));
    const path = MC_PATHS[i];
    return FS.db.ref(path).update(patch)
      .then(() => {
        mcActivePath = path;
        noteWriteOk(path);
        addLog('sync', (note || 'Мем-коин') + ' → /' + path);
        return true;
      })
      .catch((e) => {
        console.warn('Мем-коин: запись не удалась в /' + path, e);
        noteWriteError(path, e);
        return tryPath(i + 1);
      });
  };
  const start = mcActivePath ? MC_PATHS.indexOf(mcActivePath) : 0;
  return tryPath(start < 0 ? 0 : start);
}

$('mcBankAddBtn').addEventListener('click', () => {
  const amount = Math.max(0, Math.floor(Number($('mcBankInput').value) || 0));
  if (!amount) return toast('Укажи сумму пополнения', 'warn');
  const now = Date.now();
  const cur = S.memecoin || {};
  const bank = Math.max(0, Math.floor(Number(cur.bank) || 0)) + amount;

  S.memecoin = Object.assign({}, cur, { bank, updatedAt: now });
  $('mcBankInput').value = '';
  renderAll();
  if (!FS.db) { addLog('warn', `Банк DMC +${fmt(amount)} (локально)`); return; }

  mcWrite({ bank, updatedAt: now }, `Банк DMC +${fmt(amount)}`)
    .then(ok => ok ? toast('✅ Банк пополнен', 'ok') : toast('Банк не записан в базу', 'err'))
    .catch((e) => { console.warn(e); addLog('err', 'Не удалось пополнить банк'); toast('Ошибка записи в Firebase', 'err'); });
});

$('mcSetPriceBtn').addEventListener('click', () => {
  const raw = $('mcPriceInput').value.trim();
  if (!/^\d+$/.test(raw)) return toast('Только целое число (например 100)', 'warn');
  const price = parseInt(raw, 10);
  if (!price) return toast('Цена должна быть больше 0', 'warn');

  const now = Date.now();
  const cur = S.memecoin || {};
  const history = mcPushHist(cur.history, price);
  S.memecoin = Object.assign({}, cur, { price, history, updatedAt: now });
  renderAll();
  if (!FS.db) { addLog('warn', `Цена DMC: ${fmt(price)} (локально)`); return; }

  mcWrite({ price, history, updatedAt: now }, `Цена DMC ${fmt(price)}`)
    .then(ok => ok ? toast('✅ Цена установлена', 'ok') : toast('Цена не записана в базу', 'err'))
    .catch((e) => { console.warn(e); addLog('err', 'Не удалось установить цену'); toast('Ошибка записи в Firebase', 'err'); });
});

$('mcEnableBtn').addEventListener('click', () => {
  const now = Date.now();
  const cur = S.memecoin || {};
  const price = Math.max(1, Math.floor(Number(cur.price) || 100));
  S.memecoin = Object.assign({}, cur, { enabled: true, price, updatedAt: now });
  renderAll();
  if (!FS.db) { addLog('ok', 'Монета включена (локально)'); return; }

  mcWrite({ enabled: true, price, updatedAt: now }, 'Монета включена')
    .then(ok => ok ? toast('✅ Монета включена', 'ok') : toast('Монета не записана в базу', 'err'))
    .catch((e) => { console.warn(e); addLog('err', 'Ошибка включения'); toast('Ошибка записи в Firebase', 'err'); });
});

$('mcDisableBtn').addEventListener('click', () => {
  ask('Закрыть монету и сжечь cap?', 'Банк обнулится, все DMC в обороте сгорят, у всех игроков остатки DMC обнулятся. Это <b>необратимо</b>.', 'Сжечь', burnMemecoin);
});

function burnMemecoin() {
  const now = Date.now();
  const cur = S.memecoin || {};
  const burnCount = (Number(cur.burnCount) || 0) + 1;
  S.memecoin = Object.assign({}, cur, {
    enabled: false, bank: 0, supply: 0, burnedAt: now, burnCount, updatedAt: now
  });
  renderAll();
  if (!FS.db) {
    addLog('warn', 'Монета закрыта: банк и supply сожжены (локально)');
    toast('⚠️ Монета закрыта (локально)', 'warn');
    return;
  }
  mcWrite({ enabled: false, bank: 0, supply: 0, burnedAt: now, burnCount, updatedAt: now }, 'Монета закрыта, cap сожжён')
    .then(() => {
      // Сжигаем DMC у всех игроков. Пишем по одному пути users/<id>,
      // потому что общий update() с корня часто закрыт правилами.
      return FS.db.ref('users').once('value');
    })
    .then((snap) => {
      const users = snap.val() || {};
      const ids = Object.keys(users).filter((id) => {
        const u = users[id] || {};
        return (Number(u.memecoin) || 0) > 0 || u.memecoinTrades;
      });
      if (!ids.length) return 0;
      let done = 0;
      const next = (i) => {
        if (i >= ids.length) return done;
        return FS.db.ref('users/' + ids[i] + '/memecoin').set(0)
          .then(() => FS.db.ref('users/' + ids[i] + '/memecoinTrades').remove())
          .catch(() => {})
          .then(() => { done++; return next(i + 1); });
      };
      return next(0);
    })
    .then((count) => {
      addLog('ok', `DMC сожжены у ${count} игроков`);
      toast('✅ Монета закрыта, cap сожжён', 'ok');
      renderAll();
    })
    .catch((e) => { console.warn(e); addLog('err', 'Ошибка закрытия монеты'); toast('Ошибка закрытия', 'err'); });
}

/* ============================================================
   АНОНСЫ
   ============================================================ */
function pollTotal(p) { return p.options.reduce((s, o) => s + o.votes, 0); }
function renderPoll() {
  const box = $('pollLive');
  const p = S.poll;
  if (!p || p.closed) { box.innerHTML = '<div class="empty">Опросов нет</div>'; return; }
  const total = pollTotal(p);
  box.innerHTML = `<div class="lg" style="padding:12px;border-radius:18px">
      <div class="l-t" style="font-size:13px;font-weight:800">${esc(p.question)}</div>
      <div class="hint" style="margin-top:2px">${fmt(total)} голосов · до ${dateStr(p.endsAt)}</div>
      ${p.options.map((o, i) => `<div class="cd" style="margin-top:8px;padding:7px 10px">
          <span style="font-size:12px;font-weight:700;min-width:90px">${esc(o.text)}</span>
          <div class="bar-lite"><i style="width:${total ? Math.round(o.votes / total * 100) : 0}%"></i></div>
          <span style="font-family:ui-monospace,Menlo,monospace;font-size:11px;color:var(--gold)">${fmt(o.votes)} · ${total ? Math.round(o.votes / total * 100) : 0}%</span>
        </div>`).join('')}
      <div class="row" style="margin-top:9px">
        <button class="btn xs ok" data-pv="0">Голосовать за 1-й</button>
        <button class="btn xs ok" data-pv="1">Голосовать за 2-й</button>
      </div>
    </div>`;
}
function renderSocial() {
  renderPoll();
  $('anList').innerHTML = S.announcements.length ? S.announcements.map(a =>
    `<div class="li"><div class="l-main"><div class="l-t">${esc(a.text)}</div><div class="l-s">${dateStr(a.at)}</div></div>
      <button class="btn xs" data-an="pin" data-id="${a.id}">📌 Закрепить</button><button class="btn xs danger" data-an="del" data-id="${a.id}">✕</button></div>`).join('')
    : '<div class="empty">Анонсов нет</div>';
}
$('anSend').addEventListener('click', () => {
  const v = $('anText').value.trim();
  if (!v) return toast('Введи текст анонса', 'warn');
  S.announcements.unshift({ id: 'a' + Date.now().toString(36), text: v, at: Date.now() });
  $('anText').value = '';
  addLog('ok', `Анонс отправлен: ${v.slice(0, 48)}`);
  renderSocial(); save();
});
$('anQuick').addEventListener('click', e => {
  const c = e.target.closest('.chip');
  if (c) { $('anText').value = c.dataset.t; $('anText').focus(); }
});
$('anList').addEventListener('click', e => {
  const b = e.target.closest('[data-an]');
  if (!b) return;
  if (b.dataset.an === 'del') { S.announcements = S.announcements.filter(a => a.id !== b.dataset.id); addLog('warn', 'Анонс удалён'); }
  else { const a = S.announcements.find(x => x.id === b.dataset.id); if (a) { a.at = Date.now(); addLog('ok', 'Анонс закреплён заново'); } }
  renderSocial(); save();
});

/* ---------- опросы (как в старой админке) ---------- */
$('pollCreateBtn').addEventListener('click', () => {
  const q = $('pollQuestion').value.trim();
  const o1 = $('pollOpt1').value.trim();
  const o2 = $('pollOpt2').value.trim();
  if (!q || !o1 || !o2) return toast('Заполни вопрос и оба варианта', 'warn');
  S.poll = { question: q, options: [{ text: o1, votes: 0 }, { text: o2, votes: 0 }], endsAt: Date.now() + 24 * 36e5, closed: false };
  $('pollQuestion').value = ''; $('pollOpt1').value = ''; $('pollOpt2').value = '';
  addLog('ok', `Опрос опубликован: ${q.slice(0, 48)}`);
  toast('Опрос активен 24 часа', 'ok');
  renderSocial(); save();
});
$('pollCloseBtn').addEventListener('click', () => {
  if (!S.poll || S.poll.closed) return toast('Активного опроса нет', 'warn');
  S.poll.closed = true;
  addLog('warn', `Опрос закрыт досрочно: ${S.poll.question.slice(0, 40)}`);
  renderSocial(); save();
});
$('pollLive').addEventListener('click', e => {
  const b = e.target.closest('[data-pv]');
  if (!b || !S.poll || S.poll.closed) return;
  S.poll.options[+b.dataset.pv].votes += 1;   // голос админа в опросе
  renderPoll(); save();
});

/* ============================================================
   ИГРОКИ: награды и баны
   ============================================================ */
function renderPlayers() {
  $('bannedList').innerHTML = S.bans.length ? S.bans.map(b =>
    `<div class="li"><div class="l-main"><div class="l-t">⛔ ${esc(b.name)}</div><div class="l-s">${esc(b.reason)} · ${b.until > Date.now() ? clock(b.until - Date.now()) : 'навсегда'}${b.id === ADMIN_UID ? ' · 👑' : ''}</div></div>
      <button class="btn xs ok" data-unb="${b.id}">Разбанить</button></div>`).join('')
    : '<div class="empty">Забаненных нет</div>';
}
$('banPresets').addEventListener('click', e => {
  const c = e.target.closest('.chip');
  if (!c) return;
  $('banHours').value = c.dataset.h;
  $('banPresets').querySelectorAll('.chip').forEach(x => x.classList.remove('active'));
  c.classList.add('active');
});
$('banUserBtn').addEventListener('click', () => {
  const u = bnPicker.resolve();
  if (!u) return toast('Выбери игрока из списка', 'warn');
  const h = Math.max(0, +$('banHours').value || 0);
  S.bans = S.bans.filter(b => b.id !== u.id);
  S.bans.push({ id: u.id, name: u.name, reason: $('banReason').value.trim() || 'без причины', until: h ? Date.now() + h * 36e5 : Infinity });
  bnPicker.reset(); $('banReason').value = '';
  addLog('warn', `Бан: ${u.name} ${h ? 'на ' + h + ' ч' : 'навсегда'}`);
  toast(`Забанен ${u.name}`, 'warn');
  renderPlayers(); save();
});
function unbanById(id) {
  const b = S.bans.find(x => x.id === id);
  if (!b) return false;
  S.bans = S.bans.filter(x => x.id !== id);
  addLog('ok', `Разбанен: ${b.name}`);
  return true;
}
$('unbanUserBtn').addEventListener('click', () => {
  const u = unbPicker.resolve();
  if (!u) return toast('Выбери игрока из списка', 'warn');
  const ok = unbanById(u.id);
  unbPicker.reset();
  toast(ok ? `Разбанен ${u.name}` : `Бан не найден: ${u.name}`, ok ? 'ok' : 'err');
  renderPlayers(); save();
});
$('bannedList').addEventListener('click', e => {
  const b = e.target.closest('[data-unb]');
  if (!b) return;
  unbanById(b.dataset.unb);
  renderPlayers(); save();
});
$('giveRewardBtn').addEventListener('click', () => {
  const u = rwPicker.resolve();
  const a = +$('rewardAmount').value || 0;
  if (!u) return toast('Выбери игрока из списка', 'warn');
  if (!a) return toast('Укажи количество', 'warn');
  giveReward(u, rewardType, a);
});

/* награда в реальную базу: только своё поле, через transaction */
const REWARD_LABEL = { dilicks: '💎 диликов', money: '💰 денег', skin: '★ скин' };
function giveReward(u, type, amount) {
  if (!FS.db) {
    addLog('warn', `Локально: ${u.name} → ${fmt(amount)} ${REWARD_LABEL[type]}`);
    return toast('Firebase недоступен — только локально', 'warn');
  }
  if (type === 'skin') {
    const skinId = String(amount);
    dbTx('users/' + u.id + '/inventory', cur => {
      const arr = Array.isArray(cur) ? cur.slice() : [];
      if (!arr.includes(skinId)) arr.push(skinId);
      return arr;
    }).then(ok => ok && addLog('ok', `Скин ${skinId} → /users/${u.id}/inventory`));
    return toast(`${u.name}: скин ${skinId}`, 'ok');
  }
  dbTx('users/' + u.id + '/' + type, cur => (Number(cur) || 0) + amount)
    .then(ok => ok && addLog('ok', `+${fmt(amount)} ${REWARD_LABEL[type]} → /users/${u.id}/${type}`));
  toast(`${u.name}: +${fmt(amount)} ${REWARD_LABEL[type]}`, 'ok');
}

$('giveAllBtn').addEventListener('click', () => {
  const a = +$('giveAllAmount').value || 0;
  if (!a) return toast('Укажи количество', 'warn');
  ask('Выдать всем?', `${fmt(a)} × ${giveAllType} каждому игроку. Идёт транзакция по <span class="cmd">users/&lt;id&gt;</span> — не закрывай вкладку.`, 'Выдать всем', () => {
    if (!FS.db) return toast('Firebase недоступен — только локально', 'warn');
    const ids = USERS_CACHE.map(x => x.id);
    if (!ids.length) return toast('Список игроков ещё не загружен', 'warn');
    addLog('sync', `Раздача: ${fmt(a)} ${giveAllType} × ${ids.length} игроков`);
    giveAllBatch(ids, giveAllType, a, 0);
  });
});

/* по 12 игроков за подход, чтобы не вешать вкладку */
function giveAllBatch(ids, field, amount, i) {
  const slice = ids.slice(i, i + 12);
  Promise.all(slice.map(id => FS.db.ref('users/' + id + '/' + field).transaction(cur => (Number(cur) || 0) + amount)))
    .catch(e => console.warn(e))
    .then(() => {
      const done = i + slice.length;
      if (done % 120 === 0 && done < ids.length) addLog('sync', `Раздача: ${done}/${ids.length}`);
      if (done < ids.length) return giveAllBatch(ids, field, amount, done);
      addLog('ok', `Раздача завершена: ${fmt(amount)} ${field} для ${ids.length} игроков`);
      toast('Раздача готова', 'ok');
    });
}

/* ============================================================
   ПИЮЛИ ХЕДЕРА + ТИК
   ============================================================ */
function renderPills() {
  const now = Date.now(), u = activeUpd(), work = screenRunning();
  $('pillUpd').className = 'currency' + (u ? ' on' : '');
  $('pillUpdT').textContent = u ? (u.theme === 'halloween' ? '🎃 Хэллоуин' : '★ обнова') : 'обнов нет';
  $('ncUpd').className = 'nav-count' + (u ? '' : ' off');
  $('ncUpd').textContent = u ? 'в игре' : 'нет';

  $('pillScr').className = 'currency' + (work ? ' bad' : '');
  $('pillScrT').textContent = work ? (S.screens.type === 'infinite' ? '🔧 работы' : '⏱ ' + clock(S.screens.endsAt - now)) : 'открыта';
  $('ncScr').className = 'nav-count' + (work ? ' wait' : ' off');
  $('ncScr').textContent = work ? 'работы' : 'выкл';

  const ev = (S.events.halloween.active ? 1 : 0) + (S.events.wheel.active ? 1 : 0);
  $('ncEvt').className = 'nav-count' + (ev ? '' : ' off');
  $('ncEvt').textContent = ev || 'нет';
}

function tick() {
  const now = Date.now();
  let dirty = false;

  ['halloween', 'wheel'].forEach(k => {
    const ev = S.events[k];
    if (ev.active && ev.endsAt && now >= ev.endsAt) {
      ev.active = false;
      addLog('warn', `${k === 'halloween' ? 'Хэллоуин' : 'Колесо'} завершились по таймеру`);
      dirty = true;
    }
  });

  const sc = S.screens;
  if (sc.type === 'timer' && sc.endsAt > 0 && now >= sc.endsAt && !sc.fired) {
    sc.fired = true;
    // истёк таймер → запланированная обнова выходит по катсцене
    if (fireScheduled()) {
      sc.type = 'timer'; sc.startedAt = 0; sc.endsAt = 0;   // работы окончены, экран открыт
    } else {
      const ready = S.updates.find(u => !u.active && !u.scheduled);
      addLog(ready ? 'sync' : 'ok', ready ? `Работы окончились → можно жать СИНХРО для «${ready.title}»` : 'Работы окончены — обнова не запланирована');
      if (ready) toast('Таймер закончился — зайди в «Обновы» и жми СИНХРО', 'ok');
    }
    dirty = true;
  }

  if (dirty) renderAll();
  else {
    renderPills();
    renderMirror();
    if (document.querySelector('.view[data-view="screens"]').classList.contains('active')) {
      $('scrLeft').textContent = sc.type === 'infinite' ? '∞' : sc.endsAt > now ? clock(sc.endsAt - now) : '—';
    }
    if (document.querySelector('.view[data-view="events"]').classList.contains('active')) renderEvents();
  }
  save();
}

/* ============================================================
   ЗАПИСЬ В РЕАЛЬНЫЕ УЗЛЫ БАЗЫ. Схема совпадает со script.js:
     maintenance        {active, type:'timer'|'infinite', endTime, duration}
     events/halloween   {active, endTime, duration, goal}
     events/wheelEvent  {active, endTime, duration, spinCost}
     announcements/<id> {text, date, timestamp, isPinned}
     ban/<id>           {active, reason, endTime, isPermanent}
     users/<id>         money / dilicks / inventory / halloweenContribution
   update() пишет только наши поля — totalPool и topRewardsPaid не затираются.
   ============================================================ */
let lastPush = { us: '', maint: '', hw: '', wh: '', ann: {}, ban: {} };
const jkey = o => JSON.stringify(o);

/* Ошибки записи показываем в интерфейсе, а не только в консоли:
   иначе «админка не работает с игрой» выглядит как немой баг,
   хотя на деле Firebase отклонил запрос (PERMISSION_DENIED и т.п.). */
let lastWriteErr = { path: '', at: 0 };
function noteWriteError(path, err) {
  const msg = String((err && (err.code || err.message)) || err || 'ошибка');
  FS.lastError = { path, msg, at: Date.now() };
  const now = Date.now();
  const denied = /permission|denied/i.test(msg);
  setDbPill('bad', denied ? 'нет доступа к базе' : 'ошибка записи');
  if (path === lastWriteErr.path && now - lastWriteErr.at < 8000) return;
  lastWriteErr = { path, at: now };
  addLog('err', `Запись /${path} отклонена: ${msg}`);
  toast(denied ? '⛔ Firebase: нет прав на запись (PERMISSION_DENIED)' : '⛔ Ошибка записи в Firebase', 'err');
}
function setDbPill(tone, text) {
  const p = $('pillDb'), t = $('pillDbT');
  if (!p || !t) return;
  p.className = 'currency hide-s ' + (tone || '');
  t.textContent = text;
}
function watchFirebase() {
  if (!FS.db) { setDbPill('bad', 'нет Firebase'); return; }
  FS.db.ref('.info/connected').on('value', (snap) => {
    FS.connected = snap.val() === true;
    if (FS.connected) setDbPill('on', 'база онлайн');
    else setDbPill('wait', 'нет связи с базой');
  });
}

function dbSet(path, data, note) {
  if (!FS.db) { toast('Firebase недоступен — только локально', 'warn'); return Promise.resolve(false); }
  return FS.db.ref(path).set(data)
    .then(() => { noteWriteOk(path); if (note) addLog('sync', note + ' → /' + path); return true; })
    .catch(e => { console.warn(e); noteWriteError(path, e); addLog('err', 'Запись не удалась: /' + path); toast('Ошибка записи в Firebase', 'err'); return false; });
}
function dbUpdate(path, patch, note) {
  if (!FS.db) { toast('Firebase недоступен — только локально', 'warn'); return Promise.resolve(false); }
  return FS.db.ref(path).update(patch)
    .then(() => { noteWriteOk(path); if (note) addLog('sync', note + ' → /' + path); return true; })
    .catch(e => { console.warn(e); noteWriteError(path, e); addLog('err', 'Обновление не удалось: /' + path); toast('Ошибка записи в Firebase', 'err'); return false; });
}
function dbRemove(path, note) {
  if (!FS.db) return Promise.resolve(false);
  return FS.db.ref(path).remove()
    .then(() => { noteWriteOk(path); if (note) addLog('sync', note + ' → /' + path); return true; })
    .catch(e => { console.warn(e); noteWriteError(path, e); addLog('err', 'Удаление не удалось: /' + path); return false; });
}
function dbTx(path, fn) {
  if (!FS.db) return Promise.resolve(false);
  return FS.db.ref(path).transaction(fn)
    .then(() => { noteWriteOk(path); return true; })
    .catch(e => { console.warn(e); noteWriteError(path, e); addLog('err', 'Транзакция не прошла: /' + path); return false; });
}

/* экран работ -> maintenance */
function syncMaintenance() {
  if (!FS.db) return;
  const running = screenRunning();
  const timer = S.screens.type === 'timer' && running;
  const body = {
    active: running,
    type: S.screens.type,
    endTime: timer ? S.screens.endsAt : null,
    duration: timer ? Math.max(1, Math.round((S.screens.endsAt - (S.screens.startedAt || S.screens.endsAt)) / 1000)) : null
  };
  const key = jkey(body);
  if (key === lastPush.maint) return;
  lastPush.maint = key;
  FS.db.ref('maintenance').set(body)
    .then(() => noteWriteOk('maintenance'))
    .catch(e => { console.warn('maintenance write failed', e); noteWriteError('maintenance', e); });
}

/* ивенты -> events/halloween, events/wheelEvent */
function syncEvents() {
  if (!FS.db) return;
  const hw = S.events.halloween;
  const hwBody = { active: !!hw.active, endTime: hw.active ? hw.endsAt : null, duration: Math.round(hw.total / 1000), goal: hw.goal };
  const hwKey = jkey(hwBody);
  if (hwKey !== lastPush.hw) {
    lastPush.hw = hwKey;
    FS.db.ref('events/halloween').update(hwBody)
      .then(() => noteWriteOk('events/halloween'))
      .catch(e => { console.warn(e); noteWriteError('events/halloween', e); });
  }
  const wh = S.events.wheel;
  const whBody = { active: !!wh.active, endTime: wh.active ? wh.endsAt : null, duration: Math.round(wh.total / 1000), spinCost: wh.spinCost };
  const whKey = jkey(whBody);
  if (whKey !== lastPush.wh) {
    lastPush.wh = whKey;
    FS.db.ref('events/wheelEvent').update(whBody)
      .then(() => noteWriteOk('events/wheelEvent'))
      .catch(e => { console.warn(e); noteWriteError('events/wheelEvent', e); });
  }
}

/* анонсы -> announcements/<id> */
function syncAnnouncements() {
  if (!FS.db) return;
  const alive = {};
  S.announcements.forEach(a => {
    alive[a.id] = 1;
    const body = { text: a.text, date: dateStr(a.at), timestamp: a.at, isPinned: !!a.pinned };
    if (jkey(lastPush.ann[a.id]) !== jkey(body)) {
      lastPush.ann[a.id] = body;
      FS.db.ref('announcements/' + a.id).update(body)
        .then(() => noteWriteOk('announcements/' + a.id))
        .catch(e => { console.warn(e); noteWriteError('announcements/' + a.id, e); });
    }
  });
  Object.keys(lastPush.ann).forEach(id => {
    if (!alive[id]) { delete lastPush.ann[id]; FS.db.ref('announcements/' + id).remove().catch(e => { console.warn(e); noteWriteError('announcements/' + id, e); }); }
  });
}

/* баны -> ban/<id> */
function syncBans() {
  if (!FS.db) return;
  const alive = {};
  S.bans.forEach(b => {
    alive[b.id] = 1;
    const perm = !isFinite(b.until);
    const body = { active: true, reason: b.reason, endTime: perm ? null : b.until, isPermanent: perm };
    if (jkey(lastPush.ban[b.id]) !== jkey(body)) {
      lastPush.ban[b.id] = body;
      FS.db.ref('ban/' + b.id).set(body)
        .then(() => noteWriteOk('ban/' + b.id))
        .catch(e => { console.warn(e); noteWriteError('ban/' + b.id, e); });
    }
  });
  Object.keys(lastPush.ban).forEach(id => {
    if (!alive[id]) { delete lastPush.ban[id]; FS.db.ref('ban/' + id).remove().catch(e => { console.warn(e); noteWriteError('ban/' + id, e); }); }
  });
}

function syncAll() {
  if (!FS.ready || !FS.db) return;
  // syncUpdateState обязателен: иначе после перезагрузки админки
  // /updateState остаётся старым и игра не видит включённую обнову.
  syncUpdateState();
  syncMaintenance(); syncEvents(); syncAnnouncements(); syncBans();
}

function renderAll() {
  renderPills();
  renderUpd();
  renderScreens();
  renderEvents();
  renderMemecoin();
  renderSocial();
  renderPlayers();
  renderLog();
  save();
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { $('modal').classList.remove('on'); closeAllPickers(null); }
});

/* ---------- загрузка состояния из Firebase ---------- */
async function bootFromFirebase() {
  if (FS.db) {
    try {
      const v = await FS.loadFromDb();
      // Из /adminPreviewState берём ТОЛЬКО лог. Всё игровое состояние
      // приходит подписками из реальных узлов — иначе старая копия
      // перетирала бы их при каждой перезагрузке страницы.
      if (v && Array.isArray(v.log)) S.log = v.log;
      addLog('ok', 'Firebase подключён — состояние читаю из реальных узлов');
    } catch (e) {
      console.warn(e);
      FS.ready = true;
      FS.loadOk = false;
      noteWriteError('adminPreviewState', e);
      addLog('err', 'Не удалось подключиться к Firebase');
    }
  } else {
    addLog('warn', 'Firebase SDK не подключён — только локальный просмотр');
  }
  attachRealtimeWatches();
  renderAll();
}

/* список обнов берём из кода (UPDATES), состояние — из записи */
function mergeUpdates(rawList) {
  return UPDATES.map(u => {
    const found = Array.isArray(rawList) ? rawList.find(x => x && x.id === u.id) : null;
    return { id: u.id, theme: u.theme, title: u.title, active: !!(found && found.active), scheduled: !!(found && found.scheduled) };
  });
}

/* подписки на реальные узлы игры: обнова видела бы их в проде.
   Здесь preview-админка сама пишет в эти же пути (см. push* ниже),
   а подписки нужны, чтобы видеть изменения с других вкладок/устройств. */
function attachRealtimeWatches() {
  if (!FS.db) return;
  FS.db.ref('.info/connected').on('value', (snap) => {
    FS.connected = snap.val() === true;
    updateDbPill();
  });
  /* updateState — единственный источник правды по обнове.
     Раньше админка брала active/scheduled из своей копии в
     /adminPreviewState, поэтому выключенная обнова возвращалась. */
  FS.db.ref('updateState').on('value', snap => {
    const u = snap.val() || {};
    const activeId = u.activeId || null;
    const scheduledId = u.scheduledId || null;
    S.updates = UPDATES.map(def => ({
      id: def.id,
      theme: def.theme,
      title: def.title,
      active: activeId === def.id,
      scheduled: scheduledId === def.id
    }));
    if (u.screenTheme) S.screens.theme = u.screenTheme;
    lastPush.us = jkey({
      activeId, activeTheme: u.activeTheme || null,
      scheduledId, scheduledTheme: u.scheduledTheme || null,
      screenTheme: S.screens.theme
    });
    renderUpd(); renderScreens(); renderPills();
  }, () => {});
  FS.db.ref('maintenance').on('value', snap => {
    const m = snap.val();
    if (!m) return;
    /* прод-семантика maintenance: {active, type: 'timer'|'infinite', endsAt}.
       Тему экранаpreview хранит у себя (в проде — отдельный узел screenTheme). */
    /* прод-схема узла: {active, type, endTime, duration}.
       Игнорируем собственное эхо — иначе только что запущенный таймер
       перезаписывался бы нул и «не запускался» вовсе. */
    const echo = jkey({ active: !!m.active, type: m.type || 'timer', endTime: m.endTime || null, duration: m.duration || null });
    if (echo === lastPush.maint) return;
    const endsAt = (m.active && m.endTime) ? Number(m.endTime) : 0;
    if (endsAt !== S.screens.endsAt) S.screens.startedAt = endsAt ? Date.now() : 0;
    S.screens.type = m.type === 'infinite' ? 'infinite' : 'timer';
    S.screens.endsAt = endsAt;
    S.screens.fired = false;
    renderScreens(); renderPills(); renderUpd();
  });
  FS.db.ref('events/halloween').on('value', snap => {
    const h = snap.val(); if (!h) return;
    S.events.halloween.active = !!h.active;
    // duration в базе хранится в СЕКУНДАХ, а в админке total — в миллисекундах.
    // Без умножения на 1000 syncEvents() при каждом старте делил его снова,
    // и длительность ивента за несколько перезагрузок превращалась в 0.
    S.events.halloween.total = h.duration
      ? h.duration * 1000
      : (h.endTime && h.startTime ? h.endTime - h.startTime : 7 * 864e5);
    S.events.halloween.endsAt = h.endTime || 0;
    S.events.halloween.goal = h.goal ?? S.events.halloween.goal;
    if (typeof h.totalPool === 'number') S.pool = h.totalPool;
    renderEvents(); renderMirror();
  });
  FS.db.ref('events/wheelEvent').on('value', snap => {
    const w = snap.val(); if (!w) return;
    S.events.wheel.active = !!w.active;
    S.events.wheel.total = w.duration ? w.duration * 1000 : S.events.wheel.total;
    S.events.wheel.endsAt = w.endTime || 0;
    S.events.wheel.spinCost = w.spinCost ?? S.events.wheel.spinCost;
    renderEvents(); renderMirror();
  });
  // Мем-коин может жить в одном из трёх узлов (зависит от правил Firebase).
  // Слушаем все и берём запись с самым свежим updatedAt.
  MC_PATHS.forEach((path) => {
    FS.db.ref(path).on('value', (snap) => {
      const v = snap.val();
      if (!v || typeof v !== 'object') return;
      const incoming = mcNorm(v);
      const current = S.memecoin || DEFAULTS.memecoin;
      if (incoming.updatedAt < (Number(current.updatedAt) || 0)) return;
      S.memecoin = incoming;
      if (path !== 'memecoin') mcActivePath = path;
      renderMemecoin();
    }, () => { /* путь закрыт правилами — молча пропускаем */ });
  });
  FS.db.ref('polls/current').on('value', snap => {
    S.poll = snap.val() || null;
    renderPoll();
  });
  FS.db.ref('announcements').on('value', snap => {
    const v = snap.val();
    S.announcements = v ? Object.keys(v).map(k => ({ id: k, text: v[k].text, at: v[k].timestamp || v[k].createdAt || Date.now(), pinned: !!v[k].isPinned })) : [];
    renderSocial();
  });
  FS.db.ref('ban').on('value', snap => {
    const v = snap.val() || {};
    S.bans = Object.keys(v).filter(k => v[k] && v[k].active !== false).map(k => ({
      id: k,
      name: (USERS_CACHE.find(u => u.id === k) || {}).name || k,
      reason: v[k].reason || 'без причины',
      until: v[k].isPermanent ? Infinity : (v[k].endTime || Infinity)
    }));
    renderPlayers();
  });
  FS.db.ref('users').on('value', snap => {
    const v = snap.val() || {};
    USERS_CACHE = Object.keys(v).map(id => ({
      id, name: (v[id].settings && v[id].settings.displayName) || v[id].username || id,
      username: v[id].username || ''
    })).sort((a, b) => a.name.localeCompare(b.name));
    renderPlayers();
  }, () => {});
}

$('adminUid').textContent = "UID: " + ADMIN_UID;   // в проде — реальный uid админа из Firebase
renderAll();          // безопасно: syncArmed=false, запись в узлы не пойдёт
bootFromFirebase();
setInterval(tick, 1000);
$('btnLog').addEventListener('click', () => { const on = $('logBadge').classList.toggle('on'); if (on) renderLog(); });