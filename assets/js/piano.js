/**
 * Pagina statica del piano di allenamento.
 *
 * Era uno script inline con `togglePhase()` globale richiamato da attributi
 * `onclick`: entrambi impediscono una CSP senza `script-src 'unsafe-inline'`.
 * Qui gli handler sono registrati sui `data-phase` e lo stato ARIA resta
 * allineato all'apertura del pannello.
 */

function togglePhase(button) {
  const phase = document.getElementById(button.dataset.phase);
  if (!phase) return;
  const open = phase.classList.toggle('open');
  button.setAttribute('aria-expanded', open ? 'true' : 'false');
}

document.querySelectorAll('.phase-header[data-phase]').forEach((button) => {
  button.addEventListener('click', () => togglePhase(button));
});

// Animazione della barra di avanzamento: parte dopo il primo paint.
const bar = document.getElementById('pbar');
if (bar) {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  setTimeout(() => {
    bar.style.width = '8%';
  }, reduced ? 0 : 800);
}
