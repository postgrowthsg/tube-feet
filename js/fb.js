// Firebase connection shared by every page.
// These config values are public by design; the security rules (database.rules.json) protect the data.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, signInAnonymously, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getDatabase, ref, onValue, set, update, push, get, remove, runTransaction, serverTimestamp, onDisconnect,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

const firebaseConfig = {
  apiKey: 'AIzaSyC3IoWrdU0JE04sD3YcLqwi_J43TRLWTg0',
  authDomain: 'tube-feet.firebaseapp.com',
  databaseURL: 'https://tube-feet-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'tube-feet',
  storageBucket: 'tube-feet.firebasestorage.app',
  messagingSenderId: '774126096847',
  appId: '1:774126096847:web:ce24d425b85f746a3182ba',
};

// The facilitator account. Must match the email in database.rules.json.
export const HOST_EMAIL = 'postgrowthsg@gmail.com';

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app);
export { ref, onValue, set, update, push, get, remove, runTransaction, serverTimestamp, onDisconnect };

// Server clock: every device measures fades against the same clock.
let offset = 0;
onValue(ref(db, '.info/serverTimeOffset'), (s) => { offset = s.val() || 0; });
export const serverNow = () => Date.now() + offset;

export function whenSignedIn() {
  return new Promise((resolve) => {
    const stop = onAuthStateChanged(auth, (u) => { if (u !== undefined) { stop(); resolve(u); } });
  });
}

export async function ensureAnon() {
  const u = await whenSignedIn();
  if (u) return u;
  const cred = await signInAnonymously(auth);
  return cred.user;
}

export async function hostSignIn() {
  const cred = await signInWithPopup(auth, new GoogleAuthProvider());
  return cred.user;
}
export const hostSignOut = () => signOut(auth);

// Client-side check only decides what to show; the rules are what actually enforce it.
export function looksLikeHost(u) {
  return !!u && !u.isAnonymous && u.email === HOST_EMAIL;
}

export const S = (sid, ...rest) => ['sessions', sid, ...rest].join('/');
export const r = (path) => ref(db, path);
export const param = (k) => new URLSearchParams(location.search).get(k);
