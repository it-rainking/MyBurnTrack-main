/**
 * BurnTrack — modulo principale.
 *
 * Orchestrazione: autenticazione (`auth.js`), dati (`store.js`), grafico
 * (`chart.js`), helper DOM (`ui.js`). Nessuna logica di rete o di rendering
 * vive qui dentro se non il collegamento tra i moduli e gli elementi.
 */
import {
  signInWithGoogle,
  signOutUser,
  resolveRedirectSignIn,
  observeAuth,
  watchSessionValidity,
  safeAvatarURL,
} from './auth.js';
import {
  LIMITS,
  VALID_FASE,
  emptyWeek,
  weekKey,
  loadAll,
  saveWeights,
  saveSessions,
} from './store.js';
import { renderChart, destroyChart } from './chart.js';
import {
  $,
  el,
  clear,
  toast,
  sync,
  setBtnLoading,
  openModal,
  closeModalEl,
  trapFocus,
} from './ui.js';
import { QUOTES } from './quotes.js';

/* ── COSTANTI ────────────────────────────────────────────────────────────── */

const START_WEIGHT = 92;
const GOAL_WEIGHT = 80;
const DAYS = ['Lun', 'Mer', 'Ven'];

/* ── STATO ───────────────────────────────────────────────────────────────── */

let currentUser = null;
let currentWeek = 1;
let modalIdx = null; // indice sessione aperta nel modal (0,1,2 | null)
let data = { weights: [], sessions: {} };

/* ── VALIDAZIONE INPUT ───────────────────────────────────────────────────── */

/**
 * Converte i tre campi del modal in numeri, o restituisce un errore.
 * Il campo vuoto è legittimo e diventa `null`; una stringa non numerica no.
 * (Prima `parseFloat` veniva chiamato senza controllare i caratteri residui,
 * quindi "12abc" passava come 12.)
 */
function parseMetrics(metriRaw, velRaw, kcalRaw) {
  const fields = [
    ['metri', metriRaw, LIMITS.METRI_MAX, 'Metri non validi (0–9999)'],
    ['velocita', velRaw, LIMITS.VEL_MAX, 'Velocità non valida (0–20 km/h)'],
    ['kcal', kcalRaw, LIMITS.KCAL_MAX, 'Kcal non valide (0–9999)'],
  ];

  const out = {};
  for (const [key, raw, max, message] of fields) {
    const s = String(raw ?? '').trim();
    if (s === '') {
      out[key] = null;
      continue;
    }
    const n = Number(s); // Number(), non parseFloat(): "12abc" deve fallire
    if (!Number.isFinite(n) || n < 0 || n > max) return { error: message };
    out[key] = n;
  }
  return out;
}

/* ── SETTIMANE ───────────────────────────────────────────────────────────── */

function getWeek() {
  const key = weekKey(currentWeek);
  if (!data.sessions[key]) data.sessions[key] = emptyWeek();
  return data.sessions[key];
}

/** Ultima settimana con almeno una sessione completata (1 se non c'è nulla). */
function getCurrentWeekNum() {
  let lastActive = 1;
  for (let w = 1; w <= LIMITS.TOTAL_WEEKS; w++) {
    const wd = data.sessions[weekKey(w)];
    if (wd?.sessions?.some((s) => s.done)) lastActive = w;
  }
  return lastActive;
}

function updateBtnOggi() {
  const btn = $('btnOggi');
  if (btn) btn.classList.toggle('current', currentWeek === getCurrentWeekNum());
}

/* ── PESO ────────────────────────────────────────────────────────────────── */

function renderWeight() {
  const ws = data.weights;
  const list = $('historyList');

  if (!ws.length) {
    $('progFill').style.width = '0%';
    $('progPct').textContent = '—';
    clear(list);
    return;
  }

  const latest = ws[ws.length - 1].kg;
  const lost = START_WEIGHT - latest;
  const total = START_WEIGHT - GOAL_WEIGHT;
  const pct = Math.min(100, Math.max(0, (lost / total) * 100));

  $('progFill').style.width = `${pct}%`;
  $('progPct').textContent =
    lost > 0
      ? `−${lost.toFixed(1)} kg persi · ${pct.toFixed(0)}% dell'obiettivo`
      : lost < 0
        ? `+${Math.abs(lost).toFixed(1)} kg — dai, si riparte!`
        : 'Peso invariato';

  clear(list);
  [...ws].reverse().slice(0, 8).forEach((w, i, arr) => {
    const prev = arr[i + 1];
    const delta = prev ? w.kg - prev.kg : null;
    const dStr = new Date(w.date).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' });

    const row = el('div', 'history-item');
    row.append(el('span', 'h-date', dStr), el('span', 'h-weight', `${w.kg} kg`));

    const deltaEl = el('span', 'h-delta');
    if (delta !== null) {
      deltaEl.classList.add(delta <= 0 ? 'neg' : 'pos');
      deltaEl.textContent = `${delta > 0 ? '+' : ''}${delta.toFixed(1)} kg`;
    } else {
      deltaEl.classList.add('none');
      deltaEl.textContent = '—';
    }
    row.append(deltaEl);
    list.appendChild(row);
  });
}

async function onLogWeight() {
  const btn = $('btnLogWeight');
  const raw = $('weightInput').value.trim();
  const val = Number(raw);

  if (raw === '' || !Number.isFinite(val) || val < LIMITS.WEIGHT_MIN || val > LIMITS.WEIGHT_MAX) {
    toast(`Peso non valido (${LIMITS.WEIGHT_MIN}–${LIMITS.WEIGHT_MAX} kg)`);
    return;
  }

  const today = new Date().toDateString();
  const todayCount = data.weights.filter((w) => new Date(w.date).toDateString() === today).length;
  if (todayCount >= LIMITS.MAX_WEIGHTS_PER_DAY) {
    toast(`Max ${LIMITS.MAX_WEIGHTS_PER_DAY} pesate al giorno`);
    return;
  }

  // Snapshot per il rollback: se il salvataggio fallisce la UI non deve
  // continuare a mostrare un dato che sul server non esiste.
  const previous = data.weights;
  data.weights = [...previous, { kg: +val.toFixed(1), date: new Date().toISOString() }];

  setBtnLoading(btn, true);
  renderWeight();
  $('weightInput').value = '';
  sync('syncDotW', 'syncLabelW', 'syncing', 'Salvataggio…');

  try {
    await saveWeights(currentUser.uid, data.weights);
    sync('syncDotW', 'syncLabelW', 'synced', 'Salvato ✓');
    toast(`${val} kg registrato 🔥`);
  } catch (error) {
    console.error('[weights] salvataggio fallito', error);
    data.weights = previous;
    renderWeight();
    sync('syncDotW', 'syncLabelW', 'error', 'Errore sync');
    toast('Errore salvataggio');
  } finally {
    setBtnLoading(btn, false);
  }
}

/* ── REMIND ──────────────────────────────────────────────────────────────── */

function renderRemind() {
  const day = new Date().getDay();
  const daysTo = day === 1 ? 0 : (8 - day) % 7;
  const text = $('remindText');

  if (daysTo === 0) {
    $('daysToWeigh').textContent = 'OGGI';
    clear(text);
    text.append(
      '⚡ ',
      el('strong', null, 'Oggi è lunedì!'),
      " Pesati ora, prima di salire sul tapis. A digiuno, stesso momento della scorsa settimana.",
    );
  } else {
    $('daysToWeigh').textContent = `${daysTo}gg`;
    clear(text);
    text.append('Pesati ogni ', el('strong', null, 'lunedì mattina'), ' appena sveglio, a digiuno, prima di salire sul tapis.');
  }
}

/* ── SESSIONI ────────────────────────────────────────────────────────────── */

function renderSessions() {
  const wd = getWeek();
  $('weekLabel').textContent = `Settimana ${currentWeek}`;

  const grid = $('sessionsGrid');
  clear(grid);

  DAYS.forEach((d, i) => {
    const s = wd.sessions[i];
    const btn = el('button', `session-btn${s.done ? ' done' : ''}`);
    btn.type = 'button';
    btn.setAttribute('aria-label', `${d} — ${s.done ? 'Completata' : 'Da fare'}`);
    btn.append(
      el('div', 's-day', d),
      el('div', 's-time', '06:00'),
      el('div', 's-label', s.done ? 'Tap per editare' : 'Tap per inserire'),
    );

    const hasMetrics = s.fase || s.metri !== null || s.velocita !== null || s.kcal !== null;
    if (s.done && hasMetrics) {
      const chips = el('div', 's-metrics');
      if (s.fase) chips.append(el('span', `s-fase-chip ${s.fase === '1' ? 'f1' : 'f2'}`, `F${s.fase}`));
      if (s.metri !== null) chips.append(el('span', 's-metric-chip', `${s.metri.toLocaleString('it-IT')} m`));
      if (s.velocita !== null) chips.append(el('span', 's-metric-chip', `${s.velocita} km/h`));
      if (s.kcal !== null) chips.append(el('span', 's-metric-chip', `${s.kcal} kcal`));
      btn.append(chips);
    }

    btn.addEventListener('click', () => openSessionModal(i));
    grid.appendChild(btn);
  });

  renderSummary(wd);
  $('notesArea').value = wd.notes || '';
}

function renderSummary(wd) {
  const done = wd.sessions.filter((s) => s.done).length;
  const kcal = wd.sessions.reduce((sum, s) => sum + (s.kcal || 0), 0);
  $('wsDone').textContent = `${done}/${LIMITS.SESSIONS_PER_WEEK}`;
  $('wsKcal').textContent = kcal > 0 ? kcal : '—';
  $('wsStreak').textContent = calcStreak();
}

function calcStreak() {
  let n = 0;
  for (let w = currentWeek; w >= 1; w--) {
    const wd = data.sessions[weekKey(w)];
    if (wd?.sessions?.every((s) => s.done)) n++;
    else break;
  }
  return n;
}

function renderTotals() {
  let sessions = 0;
  let km = 0;
  let kcal = 0;

  for (let w = 1; w <= LIMITS.TOTAL_WEEKS; w++) {
    const wd = data.sessions[weekKey(w)];
    if (!wd) continue;
    wd.sessions.forEach((s) => {
      if (!s.done) return;
      sessions++;
      km += (s.metri || 0) / 1000;
      kcal += s.kcal || 0;
    });
  }

  $('totalSessions').textContent = sessions || '—';
  $('totalKm').textContent = sessions ? km.toFixed(1) : '—';
  $('totalKcal').textContent = sessions ? Math.round(kcal) : '—';
}

/* ── MODAL SESSIONE ──────────────────────────────────────────────────────── */

function openSessionModal(idx) {
  const wd = getWeek();
  const s = wd.sessions[idx];
  const autoFase = currentWeek <= 8 ? '1' : '2';
  modalIdx = idx;

  $('modalTitle').textContent = `${DAYS[idx]} — Settimana ${currentWeek}`;
  $('modalSubtitle').textContent = s.done
    ? 'Sessione completata · modifica i dati'
    : 'Inserisci i dati della sessione';

  const activeFase = s.fase || autoFase;
  $('modalFaseSelector').querySelectorAll('.fase-btn').forEach((btn) => {
    const isActive = btn.dataset.fase === activeFase;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });

  $('modal_metri').value = s.metri ?? '';
  $('modal_vel').value = s.velocita ?? '';
  $('modal_kcal').value = s.kcal ?? '';

  openModal($('sessionModal'));
  setTimeout(() => $('modal_metri').focus(), 300);
}

function selectFase(btn) {
  const fase = btn.dataset.fase;
  if (!VALID_FASE.includes(fase)) return;
  $('modalFaseSelector').querySelectorAll('.fase-btn').forEach((b) => {
    const isActive = b === btn;
    b.classList.toggle('active', isActive);
    b.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
}

async function closeSessionModal(save = true) {
  const modal = $('sessionModal');
  if (modalIdx === null || !modal.classList.contains('open')) return;

  if (save) {
    const parsed = parseMetrics($('modal_metri').value, $('modal_vel').value, $('modal_kcal').value);
    if (parsed.error) {
      toast(parsed.error);
      return;
    }

    const activeBtn = $('modalFaseSelector').querySelector('.fase-btn.active');
    const fase = activeBtn ? activeBtn.dataset.fase : currentWeek <= 8 ? '1' : '2';
    if (!VALID_FASE.includes(fase)) {
      toast('Fase non valida');
      return;
    }

    const wd = getWeek();
    const previous = { ...wd.sessions[modalIdx] };
    Object.assign(wd.sessions[modalIdx], {
      done: true,
      metri: parsed.metri,
      velocita: parsed.velocita,
      kcal: parsed.kcal,
      fase,
    });

    const btn = $('btnModalSave');
    setBtnLoading(btn, true);
    renderSessions();
    sync('syncDotS', 'syncLabelS', 'syncing', 'Salvataggio…');

    try {
      await saveSessions(currentUser.uid, data.sessions);
      sync('syncDotS', 'syncLabelS', 'synced', 'Salvato ✓');
      toast('🔥 Sessione salvata!');
      renderChart(data.sessions);
      renderTotals();
    } catch (error) {
      console.error('[sessions] salvataggio fallito', error);
      Object.assign(wd.sessions[modalIdx], previous);
      renderSessions();
      sync('syncDotS', 'syncLabelS', 'error', 'Errore sync');
      toast('Errore salvataggio');
    } finally {
      setBtnLoading(btn, false);
    }
  }

  closeModalEl(modal);
  modalIdx = null;
}

/* ── MODAL PIANO ─────────────────────────────────────────────────────────── */

function openPiano() {
  openModal($('pianoModal'));
  setTimeout(() => {
    const bar = $('pwBar');
    if (bar) bar.style.width = '8%';
  }, 400);
}

function closePiano() {
  closeModalEl($('pianoModal'));
}

/* ── NOTE ────────────────────────────────────────────────────────────────── */

async function onSaveNotes() {
  const btn = $('btnSaveNotes');
  const wd = getWeek();
  const previous = wd.notes;

  wd.notes = $('notesArea').value.slice(0, LIMITS.NOTES_MAX_LEN);

  setBtnLoading(btn, true);
  sync('syncDotN', 'syncLabelN', 'syncing', 'Salvataggio…');

  try {
    await saveSessions(currentUser.uid, data.sessions);
    sync('syncDotN', 'syncLabelN', 'synced', 'Salvato ✓');
    toast('Note salvate ✓');
  } catch (error) {
    console.error('[notes] salvataggio fallito', error);
    wd.notes = previous;
    $('notesArea').value = previous;
    sync('syncDotN', 'syncLabelN', 'error', 'Errore sync');
    toast('Errore salvataggio');
  } finally {
    setBtnLoading(btn, false);
  }
}

/* ── CITAZIONE ───────────────────────────────────────────────────────────── */

function renderQuote() {
  const node = $('loginQuote');
  if (!node) return;
  const q = QUOTES[(new Date().getDate() - 1) % QUOTES.length];
  clear(node);
  node.append(q.q, el('strong', null, `— ${q.a}`));
}

/* ── SCHERMATE ───────────────────────────────────────────────────────────── */

function showScreen(name) {
  $('loginScreen').classList.toggle('is-hidden', name !== 'login');
  $('loadingScreen').classList.toggle('is-hidden', name !== 'loading');
  $('appWrap').classList.toggle('is-hidden', name !== 'app');
}

/**
 * Azzera lo stato in memoria. Chiamato al logout e alla scadenza sessione:
 * senza questo, i dati del vecchio utente restavano nel DOM e nelle variabili
 * di modulo fino al reload della pagina.
 */
function resetState() {
  data = { weights: [], sessions: {} };
  currentUser = null;
  currentWeek = 1;
  modalIdx = null;
  destroyChart();
  closeModalEl($('sessionModal'));
  closeModalEl($('pianoModal'));
  clear($('historyList'));
  clear($('sessionsGrid'));
  $('notesArea').value = '';
  $('userAvatar').removeAttribute('src');
  $('userAvatar').classList.add('is-hidden');
  $('userName').textContent = '';
}

function renderUser(user) {
  const avatar = $('userAvatar');
  const url = safeAvatarURL(user.photoURL);

  if (url) {
    avatar.src = url;
    avatar.alt = '';
    avatar.classList.remove('is-hidden');
  } else {
    // `src=""` faceva ripartire una richiesta verso la pagina stessa: meglio
    // nascondere del tutto l'elemento quando non c'è una foto valida.
    avatar.removeAttribute('src');
    avatar.classList.add('is-hidden');
  }

  $('userName').textContent = user.displayName || user.email || 'Atleta';
}

function renderAll() {
  renderWeight();
  renderRemind();
  renderSessions();
  renderChart(data.sessions);
  renderTotals();
  updateBtnOggi();
}

/* ── AUTENTICAZIONE ──────────────────────────────────────────────────────── */

async function handleAuthChange(user, isStale) {
  if (!user) {
    resetState();
    showScreen('login');
    return;
  }

  currentUser = user;
  showScreen('loading');

  try {
    const loaded = await loadAll(user.uid);
    if (isStale()) return; // l'utente è cambiato mentre caricavamo: scarta
    data = loaded;
  } catch (error) {
    console.error('[data] caricamento fallito', error);
    if (isStale()) return;
    toast('Errore nel caricamento dei dati');
    sync('syncDotW', 'syncLabelW', 'error', 'Errore sync');
  }

  if (isStale()) return;
  currentWeek = getCurrentWeekNum();
  renderUser(user);
  renderAll();
  showScreen('app');
}

/* ── EVENTI ──────────────────────────────────────────────────────────────── */

function bindEvents() {
  $('btnLogin').addEventListener('click', async () => {
    const btn = $('btnLogin');
    setBtnLoading(btn, true);
    try {
      await signInWithGoogle(toast);
    } finally {
      setBtnLoading(btn, false);
    }
  });

  $('btnLogout').addEventListener('click', async () => {
    const btn = $('btnLogout');
    setBtnLoading(btn, true);
    await signOutUser(toast);
    setBtnLoading(btn, false);
  });

  $('btnLogWeight').addEventListener('click', onLogWeight);
  $('weightInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onLogWeight();
  });

  $('btnSaveNotes').addEventListener('click', onSaveNotes);

  $('btnPrevWeek').addEventListener('click', () => {
    currentWeek = Math.max(1, currentWeek - 1);
    renderSessions();
    updateBtnOggi();
  });
  $('btnNextWeek').addEventListener('click', () => {
    currentWeek = Math.min(LIMITS.TOTAL_WEEKS, currentWeek + 1);
    renderSessions();
    updateBtnOggi();
  });
  $('btnOggi').addEventListener('click', () => {
    currentWeek = getCurrentWeekNum();
    renderSessions();
    updateBtnOggi();
    toast(`Settimana ${currentWeek}`);
  });

  // Modal sessione
  $('modalFaseSelector').addEventListener('click', (e) => {
    const btn = e.target.closest('.fase-btn');
    if (btn) selectFase(btn);
  });
  $('btnModalSave').addEventListener('click', () => closeSessionModal(true));
  $('btnModalDiscard').addEventListener('click', () => closeSessionModal(false));
  $('btnModalClose').addEventListener('click', () => closeSessionModal(false));
  $('sessionModal').addEventListener('click', (e) => {
    if (e.target === $('sessionModal')) closeSessionModal(false);
  });
  trapFocus($('sessionModal'));

  // Modal piano
  $('btnOpenPiano').addEventListener('click', openPiano);
  $('btnOpenPiano').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openPiano();
    }
  });
  $('btnClosePiano').addEventListener('click', closePiano);
  $('pianoModal').addEventListener('click', (e) => {
    if (e.target === $('pianoModal')) closePiano();
  });
  trapFocus($('pianoModal'));

  // Fasi del piano: sostituisce gli attributi onclick inline, incompatibili
  // con una CSP senza 'unsafe-inline'.
  document.querySelectorAll('.pw-ph').forEach((header) => {
    header.addEventListener('click', () => header.closest('.pw-phase')?.classList.toggle('open'));
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if ($('pianoModal').classList.contains('open')) closePiano();
    else if ($('sessionModal').classList.contains('open')) closeSessionModal(false);
  });
}

/* ── AVVIO ───────────────────────────────────────────────────────────────── */

async function init() {
  renderQuote();
  bindEvents();

  // Il risultato del redirect va risolto prima di registrare l'observer:
  // altrimenti al ritorno da Google si vede lampeggiare la schermata di login
  // prima che la sessione venga ripristinata.
  await resolveRedirectSignIn(toast);

  observeAuth(handleAuthChange);
  watchSessionValidity((msg) => {
    resetState();
    showScreen('login');
    toast(msg);
  });
}

init().catch((error) => {
  console.error('[app] inizializzazione fallita', error);
  showScreen('login');
  toast('Errore di inizializzazione');
});
