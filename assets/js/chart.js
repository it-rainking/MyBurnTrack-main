/**
 * Grafico di progressione.
 *
 * Chart.js è servito localmente da `vendor/chart.umd.min.js` e non più da
 * cdnjs: uno script di terze parti caricato senza Subresource Integrity ha
 * pieno accesso al DOM e al token di sessione, quindi una compromissione della
 * CDN equivale a una compromissione dell'app. Con la copia locale il
 * `script-src` della CSP non deve più autorizzare host esterni.
 */
import { LIMITS, weekKey } from './store.js';
import { $ } from './ui.js';

let chartInstance = null;

function buildChartData(sessions) {
  const points = [];
  for (let w = 1; w <= LIMITS.TOTAL_WEEKS; w++) {
    const wd = sessions[weekKey(w)];
    if (!wd) continue;
    wd.sessions.forEach((s, i) => {
      if (!s.done) return;
      const { velocita: vel, kcal, metri } = s;
      if (vel === null && kcal === null && metri === null) return;
      points.push({
        label: `${i + 1}-W${w}`,
        vel,
        kcal,
        dist: metri !== null ? +(metri / 100).toFixed(1) : null, // ×100 m, scala leggibile
      });
    });
  }
  return points;
}

export function renderChart(sessions) {
  const canvas = $('progressChart');
  const empty = $('chartEmpty');
  if (!canvas || !empty) return;

  const points = buildChartData(sessions);

  if (points.length === 0) {
    canvas.classList.add('is-hidden');
    empty.classList.remove('is-hidden');
    if (chartInstance) {
      chartInstance.destroy();
      chartInstance = null;
    }
    return;
  }

  canvas.classList.remove('is-hidden');
  empty.classList.add('is-hidden');

  const cfg = {
    type: 'bar',
    data: {
      labels: points.map((p) => p.label),
      datasets: [
        {
          type: 'bar',
          label: 'Kcal',
          data: points.map((p) => p.kcal),
          backgroundColor: 'rgba(255,94,26,0.55)',
          borderColor: 'rgba(255,94,26,0.85)',
          borderWidth: 1,
          borderRadius: 4,
          yAxisID: 'yKcal',
          order: 3,
        },
        {
          type: 'line',
          label: 'Vel. km/h',
          data: points.map((p) => p.vel),
          borderColor: '#60c8f5',
          backgroundColor: 'rgba(96,200,245,0.08)',
          borderWidth: 2.5,
          pointBackgroundColor: '#60c8f5',
          pointRadius: 4,
          pointHoverRadius: 6,
          tension: 0.35,
          fill: false,
          yAxisID: 'yLine',
          order: 1,
          spanGaps: true,
        },
        {
          type: 'line',
          label: 'Dist. ×100m',
          data: points.map((p) => p.dist),
          borderColor: '#c8f560',
          backgroundColor: 'rgba(200,245,96,0.08)',
          borderWidth: 2.5,
          pointBackgroundColor: '#c8f560',
          pointRadius: 4,
          pointHoverRadius: 6,
          tension: 0.35,
          fill: false,
          yAxisID: 'yLine',
          order: 2,
          spanGaps: true,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#1d1814',
          borderColor: '#2e2420',
          borderWidth: 1,
          titleColor: '#f0e8e2',
          bodyColor: '#7a6860',
          padding: 10,
          callbacks: {
            label: (ctx) => {
              const ds = ctx.dataset.label;
              const v = ctx.parsed.y;
              if (v === null || v === undefined) return null;
              if (ds === 'Kcal') return ` ${v} kcal`;
              if (ds === 'Vel. km/h') return ` ${v} km/h`;
              if (ds === 'Dist. ×100m') return ` ${(v * 100).toFixed(0)} m`;
              return ` ${v}`;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: {
            color: '#7a6860',
            font: { size: 10, family: "'Barlow Condensed', sans-serif" },
            maxRotation: 45,
            autoSkip: true,
            maxTicksLimit: 16,
          },
          grid: { color: 'rgba(46,36,32,0.6)' },
          border: { color: '#2e2420' },
        },
        yKcal: {
          type: 'linear',
          position: 'right',
          ticks: { color: 'rgba(255,94,26,0.7)', font: { size: 10 }, callback: (v) => `${v}` },
          grid: { drawOnChartArea: false },
          border: { color: '#2e2420' },
          title: { display: false },
        },
        yLine: {
          type: 'linear',
          position: 'left',
          ticks: { color: '#7a6860', font: { size: 10 } },
          grid: { color: 'rgba(46,36,32,0.5)' },
          border: { color: '#2e2420' },
          beginAtZero: false,
        },
      },
    },
  };

  if (chartInstance) {
    chartInstance.data = cfg.data;
    chartInstance.options = cfg.options;
    chartInstance.update('active');
  } else {
    chartInstance = new window.Chart(canvas, cfg);
  }
}

/** Distrugge il grafico al logout: i dati del vecchio utente non devono restare in memoria. */
export function destroyChart() {
  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }
}
