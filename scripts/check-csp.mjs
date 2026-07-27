#!/usr/bin/env node
/**
 * La Content-Security-Policy dell'app è dichiarata in tre punti:
 *
 *   · index.html   — tag <meta>, difesa di riserva se l'host non applica header
 *   · _headers     — Netlify / Cloudflare Pages
 *   · firebase.json — Firebase Hosting
 *
 * Tre copie della stessa stringa vanno fuori sincrono al primo cambiamento, e
 * una CSP disallineata è peggio di nessuna CSP: si crede di essere protetti
 * mentre l'host serve una policy vecchia. Questo script fallisce se le tre
 * copie divergono.
 *
 * Uso:  node scripts/check-csp.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

/** Normalizza spaziatura e ordine per confrontare policy equivalenti. */
function normalize(policy) {
  return policy
    .split(';')
    .map((d) => d.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .sort()
    .join('; ');
}

const sources = [];

// index.html — <meta http-equiv="Content-Security-Policy" content="…">
{
  const html = read('index.html');
  const m = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  if (!m) throw new Error('index.html: tag <meta> CSP non trovato');
  sources.push({ name: 'index.html (meta)', policy: m[1] });
}

// _headers — riga "  Content-Security-Policy: …"
{
  const headers = read('_headers');
  const m = headers.match(/^\s*Content-Security-Policy:\s*(.+)$/m);
  if (!m) throw new Error('_headers: Content-Security-Policy non trovata');
  sources.push({ name: '_headers', policy: m[1] });
}

// firebase.json — headers[].headers[] con key Content-Security-Policy
{
  const config = JSON.parse(read('firebase.json'));
  const entries = (config.hosting?.headers ?? [])
    .flatMap((rule) => rule.headers ?? [])
    .filter((h) => h.key === 'Content-Security-Policy');
  if (entries.length !== 1) {
    throw new Error(`firebase.json: attese 1 CSP, trovate ${entries.length}`);
  }
  sources.push({ name: 'firebase.json', policy: entries[0].value });
}

const baseline = normalize(sources[0].policy);
const drifted = sources.filter((s) => normalize(s.policy) !== baseline);

if (drifted.length > 0) {
  console.error('✗ CSP disallineate fra le sorgenti:\n');
  for (const s of sources) {
    console.error(`  ${s.name}\n    ${normalize(s.policy)}\n`);
  }
  process.exit(1);
}

// Controlli di regressione: direttive che non devono tornare indietro.
const forbidden = [
  ["script-src 'unsafe-inline'", /script-src[^;]*'unsafe-inline'/],
  ["script-src 'unsafe-eval'", /script-src[^;]*'unsafe-eval'/],
  ["style-src 'unsafe-inline'", /style-src[^;]*'unsafe-inline'/],
  ['CDN di terze parti in script-src', /script-src[^;]*cdnjs\.cloudflare\.com/],
];

const failures = forbidden.filter(([, re]) => re.test(baseline)).map(([label]) => label);
if (failures.length > 0) {
  console.error(`✗ direttive vietate reintrodotte: ${failures.join(', ')}`);
  process.exit(1);
}

const required = ["default-src 'none'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"];
const missing = required.filter((d) => !baseline.includes(d));
if (missing.length > 0) {
  console.error(`✗ direttive mancanti: ${missing.join(', ')}`);
  process.exit(1);
}

console.log(`✓ CSP allineata su ${sources.length} sorgenti e senza direttive non sicure`);
