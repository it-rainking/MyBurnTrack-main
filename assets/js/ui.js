/**
 * Helper DOM condivisi.
 *
 * Nota trasversale: in tutto il progetto il testo viene scritto con
 * `textContent`, mai con `innerHTML`. La versione precedente aveva una
 * funzione `esc()` che faceva escaping HTML manuale e veniva poi applicata a
 * valori già inseriti via `textContent` — doppio escaping, quindi un dato con
 * `&` compariva a schermo come `&amp;`. Costruendo i nodi non serve alcun
 * escaping: il browser non interpreta mai `textContent` come markup.
 */

export const $ = (id) => document.getElementById(id);

/** Crea un elemento con classe e testo, senza passare da innerHTML. */
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function clear(node) {
  if (node) node.replaceChildren();
}

export function show(node, visible) {
  if (node) node.classList.toggle('is-hidden', !visible);
}

/* ── TOAST ───────────────────────────────────────────────────────────────── */

let toastTimer = null;

export function toast(msg) {
  const t = $('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

/* ── INDICATORE DI SINCRONIZZAZIONE ──────────────────────────────────────── */

export function sync(dotId, labelId, state, msg) {
  const dot = $(dotId);
  const label = $(labelId);
  if (dot) dot.className = `sync-dot ${state}`;
  if (label) label.textContent = msg;
}

/* ── STATO DEI BOTTONI ───────────────────────────────────────────────────── */

export function setBtnLoading(btn, on) {
  if (!btn) return;
  btn.disabled = on;
  btn.classList.toggle('is-busy', on);
  btn.setAttribute('aria-busy', on ? 'true' : 'false');
}

/* ── MODALI ──────────────────────────────────────────────────────────────── */

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

let lastFocused = null;

/**
 * Apre un modale trattenendo il focus al suo interno.
 * I due modali dichiarano `aria-modal="true"` ma senza trap il focus da
 * tastiera usciva dietro il backdrop, rendendo raggiungibili controlli che a
 * schermo risultano bloccati.
 */
export function openModal(modal) {
  if (!modal) return;
  lastFocused = document.activeElement;
  modal.classList.add('open');
  modal.removeAttribute('aria-hidden');
  document.body.classList.add('modal-open');
}

export function closeModalEl(modal) {
  if (!modal) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');
  if (lastFocused instanceof HTMLElement) {
    lastFocused.focus({ preventScroll: true });
    lastFocused = null;
  }
}

export function trapFocus(modal) {
  modal.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const items = [...modal.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
}
