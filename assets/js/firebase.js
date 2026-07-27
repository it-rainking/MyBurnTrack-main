/**
 * Bootstrap Firebase (app, auth, firestore).
 *
 * NOTA SULLA `apiKey`: la chiave di un progetto Firebase Web NON è un segreto.
 * È un identificativo di progetto e viaggia in chiaro in ogni richiesta anche
 * quando è tenuta fuori dal sorgente. Le protezioni reali sono:
 *
 *   1. Authorized domains  → Firebase Console ▸ Authentication ▸ Settings.
 *      Solo i domini elencati possono completare un login OAuth.
 *   2. Firestore rules     → vedi `firestore.rules` in questo repo: ogni
 *      documento è leggibile/scrivibile solo dall'utente proprietario.
 *   3. API key restrictions → Google Cloud Console ▸ Credentials: limitare la
 *      chiave per HTTP referrer e alle sole API effettivamente usate.
 *
 * Vedi SECURITY.md per la checklist di deploy completa.
 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  initializeAuth,
  browserPopupRedirectResolver,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

export const firebaseConfig = Object.freeze({
  apiKey:            'AIzaSyAlBYM9nl-igdY_YtpEY3g1YuCeo-L_vSM',
  authDomain:        'mytrainingtracker-26b00.firebaseapp.com',
  projectId:         'mytrainingtracker-26b00',
  storageBucket:     'mytrainingtracker-26b00.firebasestorage.app',
  messagingSenderId: '102674127119',
  appId:             '1:102674127119:web:336bab01f3e6252035067a',
});

export const app = initializeApp(firebaseConfig);

/**
 * `initializeAuth` invece di `getAuth`: permette di dichiarare esplicitamente
 * la catena di persistenza e il resolver popup/redirect.
 *
 * La catena evita il crash in Safari private mode / WebView con storage
 * partizionato: se IndexedDB non è disponibile si degrada a localStorage e in
 * ultima istanza a sessionStorage, invece di fallire l'inizializzazione.
 */
export const auth = initializeAuth(app, {
  persistence: [
    indexedDBLocalPersistence,
    browserLocalPersistence,
    browserSessionPersistence,
  ],
  popupRedirectResolver: browserPopupRedirectResolver,
});

export const db = getFirestore(app);
