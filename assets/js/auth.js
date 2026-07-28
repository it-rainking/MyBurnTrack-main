/**
 * Flusso di accesso con Google.
 *
 * Obiettivi del modulo:
 *  - nessun dato personale hardcoded nel sorgente;
 *  - scelta popup/redirect per capability detection, non per user-agent sniffing;
 *  - il risultato del redirect viene risolto (e i suoi errori mostrati) prima
 *    di decidere quale schermata mostrare, così non c'è flash del login;
 *  - una sola richiesta di accesso alla volta;
 *  - errori tradotti in messaggi leggibili invece di codici Firebase;
 *  - sessione ri-verificata quando la tab torna in primo piano, così un account
 *    disabilitato o con credenziali revocate non resta operativo.
 */
import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  onAuthStateChanged,
  signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { auth } from './firebase.js';

/* ── PROVIDER ────────────────────────────────────────────────────────────── */

const provider = new GoogleAuthProvider();

/**
 * `select_account` sostituisce il vecchio `login_hint` con un indirizzo email
 * hardcoded: quello esponeva un dato personale nel sorgente pubblico e legava
 * l'app a un singolo account. Il selettore account permette anche di uscire da
 * una sessione Google sbagliata senza dover fare logout da Google.
 */
provider.setCustomParameters({ prompt: 'select_account' });

/** Solo i dati anagrafici di base: nessuno scope aggiuntivo viene richiesto. */
provider.addScope('email');
provider.addScope('profile');

/* ── MESSAGGI DI ERRORE ──────────────────────────────────────────────────── */

const ERROR_MESSAGES = Object.freeze({
  'auth/account-exists-with-different-credential': 'Account già registrato con un altro metodo',
  'auth/invalid-credential':      'Credenziali non valide, riprova',
  'auth/network-request-failed':  'Connessione assente — riprova',
  'auth/too-many-requests':       'Troppi tentativi, riprova tra poco',
  'auth/unauthorized-domain':     'Dominio non autorizzato per il login',
  'auth/user-disabled':           'Account disabilitato',
  'auth/web-storage-unsupported': 'Abilita i cookie per accedere',
});

/** Errori che indicano solo un annullamento dell'utente: nessun messaggio. */
const SILENT_ERRORS = new Set([
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/user-cancelled',
]);

/** Errori per cui ha senso ritentare via redirect al posto del popup. */
const REDIRECT_FALLBACK_ERRORS = new Set([
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported',
]);

export function authErrorMessage(error) {
  const code = error?.code;
  if (!code || SILENT_ERRORS.has(code)) return null;
  return ERROR_MESSAGES[code] || 'Accesso non riuscito, riprova';
}

/* ── SCELTA POPUP / REDIRECT ─────────────────────────────────────────────── */

/**
 * Il codice precedente sceglieva il redirect via regex sullo user-agent
 * (`/iP(ad|hone|od)/`), che è falsificabile, sbaglia su iPadOS desktop-mode e
 * non copre le WebView Android. Qui si guarda la capability reale: nei contesti
 * senza un vero contesto di finestra apribile (PWA installata, WebView in-app)
 * il popup non si apre o non riesce a comunicare con l'opener.
 */
function popupUnavailable() {
  try {
    // PWA installata: nessun browser chrome, il popup viene soppresso.
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches === true ||
      window.matchMedia?.('(display-mode: fullscreen)').matches === true ||
      window.navigator.standalone === true;
    if (standalone) return true;

    // WebView in-app (Instagram, Facebook, ecc.): `window.open` esiste ma è inerte.
    if (typeof window.open !== 'function') return true;

    // Frame di terze parti: il popup non potrebbe raggiungere l'opener.
    if (window.top !== window.self) return true;
  } catch {
    // Accesso a window.top bloccato ⇒ siamo in un frame cross-origin.
    return true;
  }
  return false;
}

/* ── SIGN IN ─────────────────────────────────────────────────────────────── */

let signInInFlight = false;

/**
 * Avvia l'accesso con Google.
 * @param {(msg: string) => void} notify callback per i messaggi all'utente
 * @returns {Promise<boolean>} true se è partito un redirect o un popup andato a buon fine
 */
export async function signInWithGoogle(notify = () => {}) {
  // Guardia di rientranza: senza, un doppio tap apre due popup e il secondo
  // annulla il primo con `auth/cancelled-popup-request`.
  if (signInInFlight) return false;
  signInInFlight = true;

  try {
    if (popupUnavailable()) {
      await signInWithRedirect(auth, provider);
      return true; // la pagina sta per essere sostituita
    }

    try {
      await signInWithPopup(auth, provider);
      return true;
    } catch (error) {
      if (REDIRECT_FALLBACK_ERRORS.has(error?.code)) {
        await signInWithRedirect(auth, provider);
        return true;
      }
      throw error;
    }
  } catch (error) {
    const msg = authErrorMessage(error);
    if (msg) notify(msg);
    return false;
  } finally {
    signInInFlight = false;
  }
}

/* ── SIGN OUT ────────────────────────────────────────────────────────────── */

export async function signOutUser(notify = () => {}) {
  try {
    await signOut(auth);
    return true;
  } catch (error) {
    notify(authErrorMessage(error) || 'Uscita non riuscita');
    return false;
  }
}

/* ── AVVIO ───────────────────────────────────────────────────────────────── */

/**
 * Risolve un eventuale ritorno da `signInWithRedirect`.
 *
 * Prima questo era `getRedirectResult(auth).catch(() => {})`: un login fallito
 * al ritorno dal redirect lasciava l'utente sulla schermata di accesso senza
 * alcuna spiegazione. Va atteso *prima* di registrare l'observer, altrimenti si
 * vede un lampeggio della schermata di login mentre la sessione viene ripristinata.
 */
export async function resolveRedirectSignIn(notify = () => {}) {
  try {
    return await getRedirectResult(auth);
  } catch (error) {
    const msg = authErrorMessage(error);
    if (msg) notify(msg);
    return null;
  }
}

/**
 * Osserva lo stato di autenticazione serializzando i callback asincroni.
 *
 * L'handler originale era `async` e non protetto: un logout durante il
 * caricamento dei dati lasciava arrivare la risposta Firestore del vecchio
 * utente dopo il cambio di stato, disegnando i suoi dati sulla sessione nuova.
 * Il contatore di generazione scarta i risultati obsoleti.
 */
export function observeAuth(handler) {
  let generation = 0;

  return onAuthStateChanged(auth, (user) => {
    const current = ++generation;
    const isStale = () => current !== generation;
    Promise.resolve(handler(user, isStale)).catch((error) => {
      console.error('[auth] observer error', error);
    });
  });
}

/**
 * Ri-verifica la sessione quando la tab torna visibile.
 *
 * Firebase rinnova il token in background, ma non rileva da solo un account
 * disabilitato o le credenziali revocate da un altro dispositivo finché non
 * serve un nuovo token. `reload()` forza il controllo lato server.
 */
export function watchSessionValidity(onInvalid) {
  const check = async () => {
    const user = auth.currentUser;
    if (!user || document.visibilityState !== 'visible') return;
    try {
      await user.reload();
    } catch (error) {
      const code = error?.code;
      if (code === 'auth/network-request-failed') return; // offline, non è una revoca
      console.warn('[auth] sessione non più valida:', code);
      await signOut(auth).catch(() => {});
      onInvalid?.(authErrorMessage(error) || 'Sessione scaduta, accedi di nuovo');
    }
  };

  document.addEventListener('visibilitychange', check);
  return check;
}

/* ── AVATAR ──────────────────────────────────────────────────────────────── */

const AVATAR_HOST_SUFFIX = '.googleusercontent.com';

/**
 * `photoURL` arriva dal provider e finisce in un attributo `src`. Non è un
 * vettore XSS diretto (l'`src` di una `<img>` non esegue `javascript:`), ma
 * accettarlo alla cieca significa lasciare che un valore arbitrario nel
 * profilo generi una richiesta verso un host qualsiasi — un beacon di tracking
 * a ogni caricamento. Accettiamo solo HTTPS su googleusercontent.com.
 *
 * @returns {string|null} URL sicuro, oppure null se non utilizzabile
 */
export function safeAvatarURL(photoURL) {
  if (!photoURL) return null;
  try {
    const url = new URL(photoURL, window.location.origin);
    if (url.protocol !== 'https:') return null;
    if (!url.hostname.endsWith(AVATAR_HOST_SUFFIX)) return null;
    return url.href;
  } catch {
    return null;
  }
}
