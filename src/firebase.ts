// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// Firebase: connecting, anonymous sign-in, and the live list of books.

import { initializeApp } from "firebase/app";
import { getAuth, onAuthStateChanged, signInAnonymously, signInWithCustomToken } from "firebase/auth";
import { collection, getFirestore, onSnapshot } from "firebase/firestore";
import { MANUAL_FIREBASE_CONFIG, appId, hasEnvConfig, hasManualConfig } from "./config";
import { watchEmailSwitches } from "./emailSwitches";
import { loadMemberSession, refreshOwnedBooks } from "./member";
import { claimHandedToMe } from "./myrequests";
import { renderMyPage } from "./mypage";
import { renderBooks, withShownTitle } from "./shelf";
import { appState } from "./state";

export let db = null;
export let auth = null;
export let currentUser = null;
// Resolves once the first anonymous sign-in has finished (true) or failed
// (false), so a login tapped while the page is still connecting waits for it.
let resolveSignedIn = (_ok) => {};
export const signedIn = new Promise((resolve) => (resolveSignedIn = resolve));

if (hasEnvConfig || hasManualConfig) {
  try {
    const firebaseConfig = hasEnvConfig ? JSON.parse(__firebase_config) : MANUAL_FIREBASE_CONFIG;
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    auth = getAuth(app);
  } catch (err) {
    console.error("Cloud config init error:", err);
  }
}

export async function initCloudSync() {
  if (!db || !auth) {
    resolveSignedIn(false);
    return;
  }

  try {
    if (typeof __initial_auth_token !== "undefined" && __initial_auth_token) {
      const cred = await signInWithCustomToken(auth, __initial_auth_token);
      currentUser = cred.user;
    } else {
      const cred = await signInAnonymously(auth);
      currentUser = cred.user;
    }
  } catch (err) {
    console.error("Auth error:", err);
    resolveSignedIn(false);
    return;
  }

  resolveSignedIn(Boolean(currentUser));
  if (!currentUser) return;

  // Read the email switches once now, so forms don't wait for them later.
  watchEmailSwitches();

  // If the visitor gets signed out (e.g. by another tab), sign in again so
  // saves don't fail with permission-denied.
  onAuthStateChanged(auth, async (user) => {
    if (user) {
      currentUser = user;
      return;
    }
    currentUser = null;
    try {
      currentUser = (await signInAnonymously(auth)).user;
    } catch (err) {
      console.error("Auth re-sign-in error:", err);
    }
  });

  // The saved login and the books load side by side: the shelf doesn't wait
  // for the login lookup (My page's own lists catch up when it arrives).
  const sessionLoaded = loadMemberSession();

  const booksCol = collection(db, "artifacts", appId, "public", "data", "books");

  onSnapshot(
    booksCol,
    (snapshot) => {
      const liveBooks = [];
      snapshot.forEach((docSnap) => {
        liveBooks.push(withShownTitle({ id: docSnap.id, ...docSnap.data() }));
      });
      liveBooks.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      appState.books = liveBooks;
      renderBooks();
      renderMyPage();
      refreshOwnedBooks(); // a Pass Along book I handed over leaves My books
      claimHandedToMe(); // a Pass Along book just handed to me
    },
    (err) => {
      console.error("Books listener error:", err);
    }
  );

  await sessionLoaded;
}

export function dataCol(...segs) {
  return collection(db, "artifacts", appId, "public", "data", ...segs);
}

// Make sure this visitor has an anonymous sign-in before writing.
export async function ensureSignedIn() {
  if (!auth) return false;
  if (!auth.currentUser) {
    try {
      await signInAnonymously(auth);
    } catch (err) {
      console.error("Anonymous sign-in error:", err?.code, err?.message);
      return false;
    }
  }
  currentUser = auth.currentUser;
  return Boolean(currentUser);
}
