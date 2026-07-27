/**
 * Accesso ai dati e normalizzazione.
 *
 * Regola del modulo: tutto ciò che arriva da Firestore è dato non fidato.
 * Anche in un'app monoutente il documento può essere corrotto, scritto da una
 * versione precedente con uno schema diverso, o modificato a mano dalla
 * console. La versione precedente lo passava direttamente al render
 * (`w?.list || []`), quindi un `list` non-array o una sessione senza campi
 * faceva esplodere il rendering e lasciava la pagina bianca.
 *
 * Qui ogni documento viene ricondotto a una forma nota e limitata prima di
 * essere usato, e riscritto in forma normalizzata.
 */
import { doc, getDoc, setDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { db } from './firebase.js';

/* ── LIMITI ──────────────────────────────────────────────────────────────── */

export const LIMITS = Object.freeze({
  TOTAL_WEEKS:      16,
  SESSIONS_PER_WEEK: 3,
  NOTES_MAX_LEN:    1000,
  MAX_WEIGHT_ENTRIES: 500,  // ~10 anni di pesate settimanali
  MAX_WEIGHTS_PER_DAY: 5,
  WEIGHT_MIN:  50,
  WEIGHT_MAX: 180,
  METRI_MAX:  9999,
  VEL_MAX:      20,
  KCAL_MAX:   9999,
});

export const VALID_FASE = Object.freeze(['1', '2']);

/* ── HELPER DI NORMALIZZAZIONE ───────────────────────────────────────────── */

/** Numero finito nell'intervallo, oppure null. Accetta anche le stringhe legacy. */
function num(value, min, max) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : parseFloat(value);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function str(value, maxLen) {
  if (typeof value !== 'string') return '';
  // I separatori di riga Unicode e i caratteri di controllo vengono rimossi:
  // non servono nelle note e complicano il confronto con le regole Firestore.
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u2028\u2029]/g, '').slice(0, maxLen);
}

function isoDate(value) {
  if (typeof value !== 'string') return null;
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString();
}

/* ── PESO ────────────────────────────────────────────────────────────────── */

export function sanitizeWeights(raw) {
  const list = Array.isArray(raw?.list) ? raw.list : [];

  const clean = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const kg = num(entry.kg, LIMITS.WEIGHT_MIN, LIMITS.WEIGHT_MAX);
    const date = isoDate(entry.date);
    if (kg === null || date === null) continue;
    clean.push({ kg: +kg.toFixed(1), date });
  }

  clean.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

  // Tetto alla dimensione: un documento Firestore non può superare 1 MiB e una
  // lista senza limite finirebbe per rendere il salvataggio impossibile.
  return clean.length > LIMITS.MAX_WEIGHT_ENTRIES
    ? clean.slice(clean.length - LIMITS.MAX_WEIGHT_ENTRIES)
    : clean;
}

/* ── SESSIONI ────────────────────────────────────────────────────────────── */

export function emptySession() {
  return { done: false, metri: null, velocita: null, kcal: null, fase: '' };
}

export function emptyWeek() {
  return {
    sessions: Array.from({ length: LIMITS.SESSIONS_PER_WEEK }, emptySession),
    notes: '',
  };
}

function sanitizeSession(raw) {
  // Schema legacy: l'array conteneva booleani invece di oggetti.
  if (typeof raw === 'boolean') return { ...emptySession(), done: raw };
  if (!raw || typeof raw !== 'object') return emptySession();

  const fase = String(raw.fase ?? '');
  return {
    done:     raw.done === true,
    metri:    num(raw.metri,    0, LIMITS.METRI_MAX),
    velocita: num(raw.velocita, 0, LIMITS.VEL_MAX),
    kcal:     num(raw.kcal,     0, LIMITS.KCAL_MAX),
    fase:     VALID_FASE.includes(fase) ? fase : '',
  };
}

function sanitizeWeek(raw) {
  const sessions = Array.isArray(raw?.sessions) ? raw.sessions : [];
  return {
    sessions: Array.from({ length: LIMITS.SESSIONS_PER_WEEK }, (_, i) => sanitizeSession(sessions[i])),
    notes: str(raw?.notes, LIMITS.NOTES_MAX_LEN),
  };
}

export function weekKey(week) {
  return `week_${week}`;
}

export function sanitizeSessions(raw) {
  const weeks = raw?.weeks;
  const clean = {};
  if (!weeks || typeof weeks !== 'object') return clean;

  // Solo le chiavi `week_1`..`week_16` sopravvivono: una chiave arbitraria nel
  // documento non deve poter creare settimane fantasma nell'interfaccia.
  for (let w = 1; w <= LIMITS.TOTAL_WEEKS; w++) {
    const key = weekKey(w);
    if (Object.prototype.hasOwnProperty.call(weeks, key)) {
      clean[key] = sanitizeWeek(weeks[key]);
    }
  }
  return clean;
}

/* ── REPOSITORY ──────────────────────────────────────────────────────────── */

/**
 * Il percorso del documento è costruito dall'uid della sessione corrente, mai
 * da input dell'utente, così non è possibile attraversare il path verso i dati
 * di un altro utente. Le regole in `firestore.rules` impongono lo stesso
 * vincolo lato server.
 */
function userDoc(uid, ...segments) {
  if (typeof uid !== 'string' || !uid) throw new Error('uid mancante');
  return doc(db, 'users', uid, ...segments);
}

async function read(uid, ...segments) {
  const snap = await getDoc(userDoc(uid, ...segments));
  return snap.exists() ? snap.data() : null;
}

export async function loadAll(uid) {
  const [weightsDoc, sessionsDoc] = await Promise.all([
    read(uid, 'data', 'weights'),
    read(uid, 'data', 'sessions'),
  ]);
  return {
    weights:  sanitizeWeights(weightsDoc),
    sessions: sanitizeSessions(sessionsDoc),
  };
}

export async function saveWeights(uid, weights) {
  await setDoc(userDoc(uid, 'data', 'weights'), { list: sanitizeWeights({ list: weights }) }, { merge: true });
}

export async function saveSessions(uid, sessions) {
  await setDoc(userDoc(uid, 'data', 'sessions'), { weeks: sanitizeSessions({ weeks: sessions }) }, { merge: true });
}
