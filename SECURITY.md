# Sicurezza — BurnTrack

Questo documento descrive il modello di minaccia dell'app, cosa protegge il
codice di questo repository e cosa va invece configurato nelle console Firebase
e Google Cloud. **Le impostazioni della console non sono versionabili: senza i
passaggi della checklist finale, le regole e la CSP di questo repo non bastano.**

---

## Modello di minaccia

BurnTrack è una pagina statica senza backend proprio. L'utente accede con Google
e i suoi dati vivono in due documenti Firestore. Le superfici di attacco reali
sono quindi:

| # | Superficie | Rischio |
|---|-----------|---------|
| 1 | Il client JavaScript | Script di terze parti o injection che leggono il token di sessione |
| 2 | Firestore | Accesso ai documenti di un altro utente, o scritture che corrompono i dati |
| 3 | Il flusso OAuth | Login su un dominio non autorizzato, clickjacking sul bottone di accesso |
| 4 | L'hosting | Header mancanti che annullano le protezioni del browser |

---

## 1. Client

**Content-Security-Policy.** La policy parte da `default-src 'none'` e apre solo
ciò che serve. Rispetto alla versione precedente sono cadute tre concessioni:

- `script-src 'unsafe-inline'` — tutto il JavaScript vive in `assets/js/*.js`.
  Con `'unsafe-inline'` attivo qualunque injection HTML diventava esecuzione di
  codice, e la CSP non offriva alcuna protezione reale contro l'XSS.
- `style-src 'unsafe-inline'` — tutto il CSS vive in `assets/css/*.css`; gli
  attributi `style=""` sono stati sostituiti da classi.
- `https://cdnjs.cloudflare.com` — Chart.js è servito da `vendor/`.

**Dipendenze di terze parti.** Chart.js era caricato da cdnjs senza Subresource
Integrity: uno script di terze parti ha pieno accesso al DOM e al token di
sessione, quindi una compromissione della CDN equivaleva a una compromissione
dell'app. Ora la libreria è una copia locale versionata (`vendor/chart.umd.min.js`,
Chart.js 4.4.1 dal pacchetto npm ufficiale, licenza MIT in `vendor/`).
L'SDK Firebase resta su `https://www.gstatic.com` — è l'origine di Google
stessa, e il modulo è pinnato alla versione 10.12.2.

**Rendering.** Nessun `innerHTML`, `eval`, `document.write` o
`insertAdjacentHTML` nel codice: i nodi si costruiscono con `createElement` e
`textContent`, che il browser non interpreta mai come markup.

**Dati non fidati.** Tutto ciò che arriva da Firestore passa da `store.js`, che
lo riporta a uno schema noto (tipi, intervalli, lunghezze, chiavi ammesse) prima
di usarlo. Un documento corrotto degrada in modo pulito invece di rompere il
rendering.

**URL dell'avatar.** `photoURL` arriva dal provider e finisce in un attributo
`src`: viene accettato solo se è HTTPS su `*.googleusercontent.com`, così un
valore arbitrario nel profilo non può generare una richiesta verso un host
qualsiasi a ogni caricamento della pagina.

## 2. Firestore

Le regole sono in [`firestore.rules`](firestore.rules) e vanno deployate:

```sh
firebase deploy --only firestore:rules
```

Impongono che:

- solo il proprietario (`request.auth.uid == userId`) legga o scriva i propri
  documenti, e solo con un token emesso dal provider Google;
- ogni scrittura rispetti lo schema: tipi, intervalli numerici, lunghezza delle
  note, esattamente 3 sessioni per settimana, solo le chiavi `week_1`…`week_16`;
- tutto il resto del database sia inaccessibile (Firestore nega per default).

Questo è il controllo che conta: la validazione del client può sempre essere
aggirata parlando direttamente con l'API REST di Firestore.

**Limite noto.** Il linguaggio delle regole non sa iterare una lista, quindi per
`data/weights` si validano la prima e l'ultima voce più il tetto di 500 elementi.
La voce appena aggiunta è sempre l'ultima, quindi ogni scrittura valida il dato
nuovo; il resto della lista è già stato validato dalla scrittura che l'ha inserito.

## 3. Flusso OAuth

- **Nessun dato personale nel sorgente.** Il `login_hint` con un indirizzo email
  reale è stato rimosso e sostituito da `prompt: 'select_account'`.
- **Popup o redirect per capability, non per user-agent.** La scelta guarda al
  contesto reale (PWA installata, WebView, frame di terze parti) invece di
  interrogare una regex sullo user-agent, che è falsificabile e sbaglia su
  iPadOS in modalità desktop.
- **Persistenza esplicita** con degradazione IndexedDB → localStorage →
  sessionStorage, così Safari in navigazione privata non fa fallire l'init.
- **Sessione ri-verificata** quando la tab torna in primo piano: un account
  disabilitato o con credenziali revocate da un altro dispositivo viene
  disconnesso invece di restare operativo fino alla scadenza del token.
- **Clickjacking:** `frame-ancestors 'none'` + `X-Frame-Options: DENY`. La
  direttiva `frame-ancestors` **viene ignorata in un tag `<meta>`**, quindi
  senza gli header di hosting il bottone di login sarebbe incorniciabile.

## 4. Hosting

Gli header sono dichiarati in [`_headers`](_headers) (Netlify, Cloudflare Pages)
e in [`firebase.json`](firebase.json) (Firebase Hosting):

| Header | Perché |
|---|---|
| `Content-Security-Policy` | Vedi sopra — come header è più forte del `<meta>` |
| `X-Frame-Options: DENY` | Clickjacking, per i browser più vecchi |
| `X-Content-Type-Options: nosniff` | Impedisce il MIME sniffing |
| `Referrer-Policy: strict-origin-when-cross-origin` | Non perde il path verso terze parti |
| `Permissions-Policy` | Nega fotocamera, microfono, geolocalizzazione, ecc. |
| `Cross-Origin-Opener-Policy: same-origin-allow-popups` | Isola la finestra **mantenendo funzionante `signInWithPopup`** — `same-origin` secco romperebbe il login |
| `Cross-Origin-Resource-Policy: same-origin` | Blocca l'inclusione cross-origin delle risorse |
| `Strict-Transport-Security` | Forza HTTPS |

La CSP compare in tre file. Per evitare che vadano fuori sincrono — una CSP
disallineata è peggio di nessuna CSP, perché dà l'illusione della protezione:

```sh
node scripts/check-csp.mjs
```

Lo script fallisce anche se qualcuno reintroduce `'unsafe-inline'`,
`'unsafe-eval'` o una CDN di terze parti in `script-src`.

---

## Sulla `apiKey` nel sorgente

La `apiKey` di un progetto Firebase Web **non è un segreto** e non va trattata
come tale: è un identificativo di progetto e viaggia in chiaro in ogni richiesta
anche se la si tiene fuori dal codice. Spostarla in una variabile d'ambiente non
aggiunge sicurezza in un'app puramente client-side. Ciò che protegge davvero il
progetto sono i tre punti della checklist qui sotto.

---

## Checklist di deploy

Passaggi da fare nelle console — **non sono versionabili e non sono verificabili
da questo repository**:

- [ ] **Firestore rules deployate.** `firebase deploy --only firestore:rules`.
      Verificare in Console ▸ Firestore ▸ Rules che non sia più attiva una regola
      in modalità test (`allow read, write: if true`), che scade dopo 30 giorni e
      lascia il database aperto a chiunque conosca il project id.
- [ ] **Authorized domains.** Console ▸ Authentication ▸ Settings ▸ Authorized
      domains: lasciare solo il dominio di produzione e `localhost`. Rimuovere
      ogni dominio di anteprima non più usato.
- [ ] **Restrizioni sulla API key.** Google Cloud Console ▸ Credentials ▸ la
      chiave Web: limitarla per *HTTP referrer* al dominio di produzione e alle
      sole API usate (Identity Toolkit, Token Service, Firestore, Firebase
      Installations).
- [ ] **Header attivi in produzione.** Dopo il deploy, verificare che gli header
      arrivino davvero: `curl -sI https://<dominio> | grep -i "content-security\|x-frame"`.
      Un host che ignora `_headers` lascia il sito senza `frame-ancestors`.
- [ ] **OAuth consent screen.** Google Cloud Console ▸ OAuth consent screen:
      confermare che gli scope richiesti siano solo `email` e `profile`.
- [ ] **Budget e quote.** Impostare un alert di fatturazione sul progetto: senza,
      un abuso delle quote resta invisibile fino alla fattura.

---

## Segnalare un problema

Aprire una issue privata sul repository. Non includere token, screenshot della
console con dati di sessione o l'export dei documenti Firestore.
