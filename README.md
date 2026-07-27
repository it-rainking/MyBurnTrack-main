# MyBurnTrack

Tracker personale di allenamento sul tapis roulant e di peso. Pagina statica,
accesso con Google, dati sincronizzati su Firestore.

## Struttura

```
index.html                  interfaccia principale (solo markup)
piano-tapis-roulant.html    piano di allenamento, pagina autonoma
assets/css/app.css          stili dell'app
assets/css/piano.css        stili della pagina del piano
assets/js/
  app.js                    entry point: orchestrazione e rendering
  auth.js                   flusso di accesso Google, sessione, avatar
  firebase.js               inizializzazione di app, auth e Firestore
  store.js                  lettura/scrittura Firestore + normalizzazione dati
  chart.js                  grafico di progressione
  ui.js                     helper DOM (toast, modali, stato dei bottoni)
  quotes.js                 citazioni della schermata di accesso
  piano.js                  script della pagina del piano
vendor/chart.umd.min.js     Chart.js 4.4.1 (copia locale, MIT)
firestore.rules             regole di sicurezza Firestore
firebase.json               hosting Firebase + header di sicurezza
_headers                    header di sicurezza per Netlify / Cloudflare Pages
scripts/check-csp.mjs       verifica che le tre copie della CSP siano allineate
```

Non c'è build step: i file sono serviti così come sono. Il JavaScript usa i
moduli ES nativi, quindi la pagina va servita via HTTP (`file://` non funziona).

## Sviluppo

```sh
python3 -m http.server 8000
# poi apri http://localhost:8000
```

Perché il login funzioni in locale, `localhost` deve essere fra gli *authorized
domains* in Firebase Console ▸ Authentication ▸ Settings.

## Controlli

```sh
node scripts/check-csp.mjs      # CSP allineata e senza direttive non sicure
```

## Sicurezza

Modello di minaccia, scelte di progetto e **checklist di deploy** in
[SECURITY.md](SECURITY.md). La checklist contiene passaggi da fare nelle console
Firebase e Google Cloud che non sono versionabili: senza quelli, le regole e la
CSP di questo repository non bastano.
