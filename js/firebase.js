// The one place the Firebase SDK is loaded. Every other file imports from
// here, so upgrading the SDK means changing the version in these three URLs.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getAuth,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  collection,
  getDoc,
  getDocs,
  query,
  where,
  writeBatch,
  updateDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  arrayUnion,
  addDoc,
  deleteDoc,
  orderBy,
  limit,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { firebaseConfig } from './config.js';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// Calls back with the signed-in user, or null, now and on every change.
export function watchUser(callback) {
  return onAuthStateChanged(auth, callback);
}

export function signIn() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}

export function signOutUser() {
  return signOut(auth);
}

export {
  doc,
  collection,
  getDoc,
  getDocs,
  query,
  where,
  writeBatch,
  updateDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  arrayUnion,
  addDoc,
  deleteDoc,
  orderBy,
  limit,
};
