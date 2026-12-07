// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
import "./style.css";
import emailjs from "@emailjs/browser";
import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from "firebase/auth";
import { emailKey } from "./emailKey";
import { bookProgress } from "./progress";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  runTransaction,
  writeBatch,
  serverTimestamp,
  onSnapshot
} from "firebase/firestore";

const FORMSPREE_ENDPOINT = import.meta.env.VITE_FORMSPREE_ENDPOINT || "";
// Trigger to turn Formspree ON/OFF for non-contact forms (Join Circle, Add Book, Request Book, Confirm Status).
// Contact modal always uses Formspree when FORMSPREE_ENDPOINT is set.
const ENABLE_FORMSPREE_OTHER_FORMS = import.meta.env.VITE_ENABLE_FORMSPREE_OTHER_FORMS === "true";

const CIRCLE_EMAIL = import.meta.env.VITE_CIRCLE_EMAIL;
// The circle's mail helper (a Google Apps Script web app run from the circle
// Gmail, see mail-helper/). It looks up member addresses privately and sends
// the emails that need someone else's address: request and waitlist alerts
// to the owner, and "available again" to the waitlist. Browsers never get
// those addresses. Empty = those emails aren't sent (My page still shows them).
const MAIL_HELPER_URL = import.meta.env.VITE_MAIL_HELPER_URL || "";
const STORAGE_LANG_KEY = "book_and_chai_lang_v1";
const EMAILJS_PUBLIC_KEY = import.meta.env.VITE_EMAILJS_PUBLIC_KEY;
const EMAILJS_SERVICE_ID = import.meta.env.VITE_EMAILJS_SERVICE_ID;
const EMAILJS_TEMPLATE_ID = import.meta.env.VITE_EMAILJS_TEMPLATE_ID;
const EMAILJS_REQUEST_TEMPLATE_ID = import.meta.env.VITE_EMAILJS_REQUEST_TEMPLATE_ID;

const MANUAL_FIREBASE_CONFIG = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID
};

if (emailjs && EMAILJS_PUBLIC_KEY) {
  emailjs.init({ publicKey: EMAILJS_PUBLIC_KEY });
}

let currentLang = localStorage.getItem(STORAGE_LANG_KEY) || "en";
let activeTierFilter = "all";
let lastIssuedMemberId = "";
let lastIssuedEmail = "";

const appId = typeof __app_id !== "undefined" ? __app_id : (import.meta.env.VITE_APP_ID || "book-and-chai-japan");
const hasEnvConfig = typeof __firebase_config !== "undefined" && __firebase_config;
const hasManualConfig = Boolean(MANUAL_FIREBASE_CONFIG.apiKey && MANUAL_FIREBASE_CONFIG.projectId);
let db = null;
let auth = null;
let currentUser = null;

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

let books = [];

// Offline, the database client queues writes and waits instead of failing, so
// a form could look stuck. Check the connection first, and give up on a save
// that takes too long. (Queued writes live only in this page, so asking the
// person to reload also discards any half-finished save.)
const SAVE_TIMEOUT_MS = 15000;

function isOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function withTimeout(promise, ms = SAVE_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error("Timed out waiting for the database");
      err.code = "timeout";
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Firestore Timestamp, millisecond number, or a just-written placeholder -> ms.
function toMillis(v) {
  if (typeof v === "number") return v;
  if (v && typeof v.toMillis === "function") return v.toMillis();
  if (v && typeof v.seconds === "number") return v.seconds * 1000;
  return Date.now(); // pending server timestamp: it's happening now
}

// "2 hours ago" / "2 時間前" in the current language.
function timeAgo(ms) {
  const diffSec = Math.round((ms - Date.now()) / 1000);
  if (Math.abs(diffSec) < 60) return t("act_just_now");
  const rtf = new Intl.RelativeTimeFormat(currentLang === "ja" ? "ja" : "en", { numeric: "auto" });
  const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, sec] of units) {
    if (Math.abs(diffSec) >= sec) return rtf.format(Math.round(diffSec / sec), unit);
  }
  return t("act_just_now");
}

// "Added 3 days ago · Requested 2 hours ago": shows the book and its owner are active.
function activityHtml(book) {
  const parts = [];
  const exact = (ms) => new Date(ms).toLocaleString(currentLang === "ja" ? "ja-JP" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
  if (book.createdAt) {
    const ms = toMillis(book.createdAt);
    parts.push(`<span title="${escapeHtml(exact(ms))}">${escapeHtml(t("act_listed"))} ${escapeHtml(timeAgo(ms))}</span>`);
  }
  const key = `act_${book.lastEvent}`;
  if (book.lastEvent && book.lastEvent !== "listed" && book.lastEventAt && I18N[currentLang][key]) {
    const ms = toMillis(book.lastEventAt);
    parts.push(`<span title="${escapeHtml(exact(ms))}">${escapeHtml(t(key))} ${escapeHtml(timeAgo(ms))}</span>`);
  }
  return parts.join(" · ");
}

// Message for a failed save: a timeout gets "reload and try again".
function saveErrorText(err) {
  return t(err?.code === "timeout" ? "err_timeout" : "err_save_failed");
}

// Book data comes from the database and can be written by any member, so it
// must never be inserted into the page as raw HTML.
function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const COVER_PALETTES = [
  "bg-gradient-to-br from-[#233934] via-[#2F5241] to-[#16241F]",
  "bg-gradient-to-br from-[#8C3F27] via-[#B55D3D] to-[#4A2013]",
  "bg-gradient-to-br from-[#243247] via-[#344966] to-[#151D29]",
  "bg-gradient-to-br from-[#6E3B3B] via-[#8F4F4A] to-[#3D1F1F]"
];

// Covers without an Open Library picture use the tier colour, matching
// the Pass Along (indigo) and Lend (terracotta) labels. The stored coverBg
// value is no longer used for display.
const COVER_PASS = "bg-gradient-to-br from-[#2C3D66] via-[#1E2A4A] to-[#121A2E]";
const COVER_LEND = "bg-gradient-to-br from-[#C56A45] via-[#B4532F] to-[#6E2E18]";

// The organizer's test books are stored as "[TEST] Title" (so the admin page
// can find and remove them), but the site shows just "Title": it reads
// naturally and the cover lookup finds the real book's cover. storedTitle
// keeps the saved title for writes the rules compare with it.
const TEST_TITLE_PREFIX = /^\[TEST\]\s*/;
function withShownTitle(book) {
  if (typeof book.title !== "string" || !TEST_TITLE_PREFIX.test(book.title)) return book;
  return { ...book, storedTitle: book.title, title: book.title.replace(TEST_TITLE_PREFIX, "") };
}

async function initCloudSync() {
  if (!db || !auth) return;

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
    return;
  }

  if (!currentUser) return;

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

  await loadMemberSession();

  const booksCol = collection(db, "artifacts", appId, "public", "data", "books");

  onSnapshot(
    booksCol,
    (snapshot) => {
      const liveBooks = [];
      snapshot.forEach((docSnap) => {
        liveBooks.push(withShownTitle({ id: docSnap.id, ...docSnap.data() }));
      });
      liveBooks.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      books = liveBooks;
      renderBooks();
      renderMyPage();
    },
    (err) => {
      console.error("Books listener error:", err);
    }
  );
}

function showInlineError(containerId, textId, message, showJoinLink = false) {
  const container = document.getElementById(containerId);
  const textEl = document.getElementById(textId);
  if (!container || !textEl) return;
  textEl.textContent = message;
  const joinBtn = container.querySelector("[data-i18n='inline_join_link']");
  if (joinBtn) {
    joinBtn.classList.toggle("hidden", !showJoinLink);
  }
  // Avoid showing "Join Circle" twice: hide the top link while the error offers one.
  toggleTopJoinLink(container, !showJoinLink);
  container.classList.remove("hidden");
}

function hideInlineError(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.classList.add("hidden");
  toggleTopJoinLink(container, true);
}

function toggleTopJoinLink(container, visible) {
  const form = container.closest("form");
  const topLink = form?.querySelector("[data-i18n='add_get_id_link']");
  if (topLink) topLink.classList.toggle("hidden", !visible);
}

// After a matching Member ID + email, remember it as this visitor's verified
// session (member_sessions/{uid}). The Firestore rules check this session for
// every member action and before letting anyone read a book's private
// owner contact (book_contacts), so owner emails and IDs never sit on the
// public shelf. The planned member login screen can write the same record.
async function recordMemberSession(memberId, email) {
  const ref = doc(db, "artifacts", appId, "public", "data", "member_sessions", currentUser.uid);
  await withTimeout(setDoc(ref, { memberId, email, verifiedAt: serverTimestamp() }));
}

// Is the logged-in member this book's owner (or Pass Along holder)? Only the
// owner can read a book's private record (book_contacts), so a refusal means
// "not yours". Returns true, false, or null if the database couldn't be reached.
async function ownsBook(book, member) {
  if (memberData.bookIds.has(String(book.id))) return true;
  try {
    const snap = await withTimeout(getDoc(doc(db, "artifacts", appId, "public", "data", "book_contacts", String(book.id))));
    return snap.exists() && String(snap.data().ownerMemberId || "").toUpperCase() === member.id;
  } catch (err) {
    if (err?.code === "permission-denied") return false;
    console.error("Book owner check error:", err?.code, err?.message, err);
    return null;
  }
}

// Ask the circle's mail helper to send an email that needs another member's
// address. It checks this member's login and the database itself, so it only
// sends what the database shows really happened. Best effort: returns the
// helper's answer ({ ok, sent }) or null.
async function callMailHelper(action, data) {
  if (!MAIL_HELPER_URL || !auth?.currentUser?.getIdToken) return null;
  try {
    const idToken = await auth.currentUser.getIdToken();
    // text/plain keeps it a "simple" request, which Apps Script accepts.
    const res = await withTimeout(
      fetch(MAIL_HELPER_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action, idToken, ...data })
      }),
      30000
    );
    return await res.json();
  } catch (err) {
    console.error("Mail helper error:", err?.code, err?.message, err);
    return null;
  }
}

async function verifyExistingMember(memberIdInput, emailInput = "") {
  const normalizedId = (memberIdInput || "").trim().toUpperCase();
  const normalizedEmail = (emailInput || "").trim().toLowerCase();

  // At least 3 digits, so member numbers past 999 (BC-XXXX-1000) still work.
  if (!/^BC-[A-Z0-9]{4}-\d{3,}$/.test(normalizedId)) {
    return { valid: false, reason: "not_member" };
  }

  if (!db || !currentUser) {
    return { valid: false, reason: "offline" };
  }

  try {
    const dirRef = doc(db, "artifacts", appId, "public", "data", "member_directory", normalizedId);
    const dirSnap = await getDoc(dirRef);
    if (!dirSnap.exists()) {
      return { valid: false, reason: "not_member" };
    }
    const memberData = dirSnap.data() || {};
    // The directory stores a SHA-256 of the email, never the address itself.
    // The email is always required and must match; the Firestore rules repeat
    // this check for requests and status updates, so it can't be skipped.
    const storedHash = memberData.emailHash || "";
    if (!normalizedEmail || !storedHash || storedHash !== (await emailKey(normalizedEmail))) {
      return { valid: false, reason: "email_mismatch" };
    }
    await recordMemberSession(normalizedId, normalizedEmail);
    // A matching ID + email also logs the member in on this device.
    setCurrentMember({ id: normalizedId, email: normalizedEmail, name: memberData.name || "" });
    return { valid: true, member: memberData };
  } catch (err) {
    // Couldn't reach the server: don't tell a real member they aren't one.
    console.error("Member verification error:", err?.code, err?.message, err);
    return { valid: false, reason: "connection" };
  }
}

// ---------- Member login and My page ----------
// Members log in with their Member ID and email (the same check as the
// forms). The login is the member_sessions/{uid} record for this browser's
// anonymous sign-in, so it lasts until they log out or for 30 days, matching
// the Firestore rules. Every form that checks an ID and email renews it.
const SESSION_DAYS = 30;
const SESSION_MAX_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
let currentMember = null; // { id, email, name }
let memberUnsubs = [];
const memberData = { bookIds: new Set(), ownerRequests: [], myRequests: [], requesterEmails: new Map(), checkins: [], favorites: new Map(), loaded: false };
// Live lists of requests for each of my books (owner_requests: names and
// handoff only), one per book, as the rules allow.
let ownerRequestUnsubs = new Map(); // bookId -> unsubscribe
const ownerRequestsByBook = new Map(); // bookId -> rows
const checkinsByBook = new Map(); // bookId -> status reports (checkin_notes)
let myTab = "notifications";
let notifSeenBefore = 0;
const NOTIF_SEEN_KEY = "bc_notif_seen_v1";

function dataCol(...segs) {
  return collection(db, "artifacts", appId, "public", "data", ...segs);
}

// Back from an earlier visit: use the saved login if it's still valid.
async function loadMemberSession() {
  if (!db || !currentUser) return;
  try {
    const snap = await getDoc(doc(db, "artifacts", appId, "public", "data", "member_sessions", currentUser.uid));
    const s = snap.exists() ? snap.data() : null;
    const verifiedMs = s?.verifiedAt ? toMillis(s.verifiedAt) : 0;
    if (!s || !s.memberId || Date.now() - verifiedMs > SESSION_MAX_MS) {
      setCurrentMember(null);
      return;
    }
    const dir = await getDoc(doc(db, "artifacts", appId, "public", "data", "member_directory", s.memberId));
    setCurrentMember({ id: s.memberId, email: s.email || "", name: dir.exists() ? dir.data().name || "" : "" });
  } catch (err) {
    console.error("Member session load error:", err?.code, err?.message, err);
    setCurrentMember(null);
  }
}

function setCurrentMember(member) {
  const changed = (currentMember?.id || "") !== (member?.id || "");
  currentMember = member;
  if (changed) {
    stopMemberListeners();
    if (member) startMemberListeners();
  }
  renderMemberNav();
  if (!member) closeModal("my-page-modal");
  renderMyPage();
  renderBooks();
}

// Live lists for My page. The rules only allow each query for the member's own ID.
function startMemberListeners() {
  if (!db || !currentMember) return;
  const me = currentMember.id;
  const listen = (q, apply, label) => {
    memberUnsubs.push(
      onSnapshot(
        q,
        (snap) => {
          const rows = [];
          snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
          apply(rows);
          memberData.loaded = true;
          renderMemberNav();
          renderMyPage();
        },
        (err) => console.error(`My page ${label} error:`, err?.code, err?.message, err)
      )
    );
  };
  listen(query(dataCol("book_contacts"), where("ownerMemberId", "==", me)), (rows) => {
    memberData.bookIds = new Set(rows.map((r) => String(r.id)));
    syncOwnerRequestListeners();
    renderBooks();
  }, "books");
  listen(query(dataCol("requests"), where("requesterMemberId", "==", me)), (rows) => {
    memberData.myRequests = rows;
  }, "my requests");
  listen(query(dataCol("favorites"), where("memberId", "==", me)), (rows) => {
    memberData.favorites = new Map(rows.map((r) => [String(r.bookId), toMillis(r.createdAt) || Date.now()]));
    renderBooks();
  }, "favourites");
}

// Requests for my books: one live list per book I own or hold. Check-ins
// on my books come from each book's public history.
function syncOwnerRequestListeners() {
  for (const [bookId, unsub] of ownerRequestUnsubs) {
    if (memberData.bookIds.has(bookId)) continue;
    unsub();
    ownerRequestUnsubs.delete(bookId);
    ownerRequestsByBook.delete(bookId);
    checkinsByBook.delete(bookId);
  }
  for (const bookId of memberData.bookIds) {
    if (ownerRequestUnsubs.has(bookId)) continue;
    // The book's history, live: check-ins (a member asked the circle to
    // check its status) don't change the book itself.
    const unsubEvents = onSnapshot(
      collection(db, "artifacts", appId, "public", "data", "books", bookId, "events"),
      (snap) => {
        const events = [];
        snap.forEach((d) => {
          const e = d.data();
          events.push({ type: e.type, at: toMillis(e.at) });
        });
        const book = bookById(bookId);
        eventCache.set(bookId, { stamp: book ? eventStamp(book) : "", events, loading: false });
        renderMemberNav();
        renderMyPage();
      },
      (err) => console.error("My page history error:", err?.code, err?.message, err)
    );
    const unsubRequests = onSnapshot(
      query(dataCol("owner_requests"), where("bookId", "==", bookId)),
      (snap) => {
        const rows = [];
        snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
        ownerRequestsByBook.set(bookId, rows);
        memberData.ownerRequests = [...ownerRequestsByBook.values()].flat();
        loadRequesterEmails();
        renderMemberNav();
        renderMyPage();
      },
      (err) => console.error("My page requests error:", err?.code, err?.message, err)
    );
    // Status reports on this book, with the reporter's note (no name or ID).
    const unsubCheckins = onSnapshot(
      query(dataCol("checkin_notes"), where("bookId", "==", bookId)),
      (snap) => {
        const rows = [];
        snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
        checkinsByBook.set(bookId, rows);
        memberData.checkins = [...checkinsByBook.values()].flat();
        renderMemberNav();
        renderMyPage();
      },
      (err) => console.error("My page status reports error:", err?.code, err?.message, err)
    );
    ownerRequestUnsubs.set(bookId, () => {
      unsubEvents();
      unsubRequests();
      unsubCheckins();
    });
  }
  memberData.ownerRequests = [...ownerRequestsByBook.values()].flat();
}

// The email of the member whose request is live on each of my Requested
// books (the rules let me read only that one), for the Email button.
function loadRequesterEmails() {
  for (const book of myBooks()) {
    if (book.status !== "Requested") continue;
    const req = latestRequestFor(book.id);
    if (!req || memberData.requesterEmails.has(req.id)) continue;
    memberData.requesterEmails.set(req.id, "");
    getDoc(doc(db, "artifacts", appId, "public", "data", "request_contacts", req.id))
      .then((snap) => {
        if (!snap.exists()) return;
        memberData.requesterEmails.set(req.id, snap.data().requesterContact || "");
        renderMyPage();
      })
      .catch((err) => {
        // Refused once the request is no longer live: nothing to show.
        if (err?.code !== "permission-denied") memberData.requesterEmails.delete(req.id);
      });
  }
}

function requesterEmail(req) {
  return (req && memberData.requesterEmails.get(req.id)) || "";
}

function stopMemberListeners() {
  memberUnsubs.forEach((fn) => fn());
  memberUnsubs = [];
  ownerRequestUnsubs.forEach((fn) => fn());
  ownerRequestUnsubs = new Map();
  ownerRequestsByBook.clear();
  checkinsByBook.clear();
  memberData.checkins = [];
  memberData.bookIds = new Set();
  memberData.ownerRequests = [];
  memberData.myRequests = [];
  memberData.requesterEmails = new Map();
  memberData.favorites = new Map();
  memberData.loaded = false;
}

// Requesting, joining a waitlist, confirming a status and adding a book need
// a logged-in member. A visitor who isn't logged in sees the login screen
// first (with the reason), and the action continues once they log in.
let afterLogin = null;
let loginReasonKey = "";

function requireLogin(reasonKey, action) {
  if (currentMember) {
    action();
    return;
  }
  ALL_MODAL_IDS.forEach((id) => id !== "login-modal" && closeModal(id));
  openModal("login-modal");
  afterLogin = action;
  loginReasonKey = reasonKey;
  renderLoginReason();
}

function renderLoginReason() {
  const el = document.getElementById("login-reason");
  if (!el) return;
  el.textContent = afterLogin && loginReasonKey ? t(loginReasonKey) : "";
  el.classList.toggle("hidden", !(afterLogin && loginReasonKey));
}

// Tapping a disabled (logged-out) action on a book card: a small popup by
// the button explains why, with a Log in button that continues the action.
function showLockPopover(btn, reasonKey = "", continueWith = null) {
  hideLockPopover();
  const action = btn.dataset.bookAction;
  const bookId = btn.dataset.bookId;
  const book = bookById(bookId);
  reasonKey ||= action === "confirm" ? "login_reason_confirm" : book?.status === "Available" ? "login_reason_request" : "login_reason_waitlist";
  continueWith ||= () => (action === "confirm" ? openConfirmStatusModal(bookId) : openRequestModal(bookId));
  const pop = document.createElement("div");
  pop.id = "lock-pop";
  pop.className = "lock-pop";
  pop.setAttribute("role", "dialog");
  pop.innerHTML = `<p></p><button type="button" class="book-btn-primary cursor-pointer"></button>`;
  pop.querySelector("p").textContent = t(reasonKey);
  const loginBtn = pop.querySelector("button");
  loginBtn.textContent = t("nav_login");
  loginBtn.addEventListener("click", () => {
    hideLockPopover();
    requireLogin(reasonKey, continueWith);
  });
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth || 240;
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  pop.style.top = `${r.top - (pop.offsetHeight || 90) - 8}px`;
  if (r.top < 120) pop.style.top = `${r.bottom + 8}px`;
  setTimeout(() => document.addEventListener("click", onLockOutside, true), 0);
  // Hide it once the page scrolls away from the button.
  const startY = window.scrollY;
  lockScroll = () => {
    if (Math.abs(window.scrollY - startY) > 40) hideLockPopover();
  };
  window.addEventListener("scroll", lockScroll, { passive: true });
}
let lockScroll = null;

function onLockOutside(e) {
  if (!e.target.closest("#lock-pop")) hideLockPopover();
}

function hideLockPopover() {
  document.getElementById("lock-pop")?.remove();
  if (lockScroll) window.removeEventListener("scroll", lockScroll);
  lockScroll = null;
  document.removeEventListener("click", onLockOutside, true);
}

// Bookshelf "+ Add Book": looks disabled while logged out (tap = popup).
function onShelfAddClick(btn) {
  if (currentMember) openModal("add-book-modal");
  else showLockPopover(btn, "login_reason_add", () => openModal("add-book-modal"));
}

function renderShelfAddBtn() {
  const btn = document.getElementById("shelf-add-btn");
  if (!btn) return;
  const locked = !currentMember;
  btn.classList.toggle("is-locked", locked);
  if (locked) {
    btn.setAttribute("aria-disabled", "true");
    btn.dataset.tip = t("login_tip_add");
  } else {
    btn.removeAttribute("aria-disabled");
    delete btn.dataset.tip;
  }
}

// The scrolling reminder at the bottom for visitors who aren't logged in.
// It stays until they log in (no close button), and never shows for a
// logged-in member: it waits until the saved login has been checked, so a
// member doesn't see it flash while the page loads.
let memberChecked = false;
function renderLoginTicker() {
  const el = document.getElementById("login-ticker");
  if (!el) return;
  const show = !currentMember && memberChecked;
  el.classList.toggle("hidden", !show);
  document.body.classList.toggle("has-login-ticker", show);
  renderJoinPopup();
}

// Join pop-up (lower right): for visitors who aren't logged in, once they've
// scrolled past the first screen. Closing it keeps it away for this visit.
const JOIN_POPUP_KEY = "bc_join_popup_closed";
function joinPopupClosed() {
  try {
    return sessionStorage.getItem(JOIN_POPUP_KEY) === "1";
  } catch {
    return false;
  }
}
function renderJoinPopup() {
  const el = document.getElementById("join-popup");
  if (!el) return;
  const scrolled = window.scrollY > window.innerHeight * 0.6;
  const show = !currentMember && memberChecked && scrolled && !joinPopupClosed();
  el.classList.toggle("hidden", !show);
  document.getElementById("join-popup-close")?.setAttribute("aria-label", t("join_popup_close"));
}
function dismissJoinPopup() {
  try {
    sessionStorage.setItem(JOIN_POPUP_KEY, "1");
  } catch {
    /* private mode: it just hides for now */
  }
  renderJoinPopup();
}
function joinFromPopup() {
  dismissJoinPopup();
  openModal("invite-modal");
}
// Header buttons: Contact us (everyone) and Log out (members).
document.addEventListener("click", (e) => {
  const btn = e.target instanceof Element ? e.target.closest("[data-nav]") : null;
  if (!btn) return;
  const what = btn.getAttribute("data-nav");
  if (what === "contact") openModal("contact-modal");
  else if (what === "logout") logoutMember();
});

// The pop-up's buttons: close, Join the Circle, Browse the Shelf.
document.addEventListener("click", (e) => {
  const btn = e.target instanceof Element ? e.target.closest("[data-join-popup]") : null;
  if (!btn) return;
  if (btn.getAttribute("data-join-popup") === "join") joinFromPopup();
  else dismissJoinPopup();
});
let joinPopupFrame = 0;
window.addEventListener(
  "scroll",
  () => {
    if (joinPopupFrame) return;
    joinPopupFrame = requestAnimationFrame(() => {
      joinPopupFrame = 0;
      renderJoinPopup();
    });
  },
  { passive: true }
);

// After Join the Circle: log in with the new ID straight away.
function loginWithIssuedId() {
  const id = document.getElementById("inv-issued-id")?.textContent?.trim() || lastIssuedMemberId;
  closeModal("invite-modal");
  openModal("login-modal");
  const idField = document.getElementById("login-member-id");
  const emailField = document.getElementById("login-email");
  if (idField && id) idField.value = id;
  if (emailField && lastIssuedEmail) emailField.value = lastIssuedEmail;
}

async function submitLogin(event) {
  event.preventDefault();
  const memberId = document.getElementById("login-member-id").value.trim().toUpperCase();
  const email = document.getElementById("login-email").value.trim().toLowerCase();
  if (isOffline()) {
    showInlineError("login-error", "login-error-text", t("err_offline"), false);
    return;
  }
  const btn = document.querySelector("#login-form button[type='submit']");
  if (btn) btn.disabled = true;
  const check = await verifyExistingMember(memberId, email);
  if (btn) btn.disabled = false;
  if (!check.valid) {
    if (check.reason === "email_mismatch") {
      showInlineError("login-error", "login-error-text", t("err_member_email_mismatch"), false);
    } else if (check.reason === "connection" || check.reason === "offline") {
      showInlineError("login-error", "login-error-text", t("err_connection"), false);
    } else {
      showInlineError("login-error", "login-error-text", t("err_member_not_found"), true);
    }
    return;
  }
  hideInlineError("login-error");
  event.target.reset();
  const next = afterLogin;
  closeModal("login-modal");
  showToast(t("login_welcome_title"), fillTemplate(t("login_welcome_msg"), { name: currentMember?.name || memberId }));
  // Point out where My page lives from now on (the button at the top).
  const myPageBtn = document.getElementById("member-nav-btn");
  if (myPageBtn) {
    myPageBtn.classList.add("hint-pulse");
    setTimeout(() => myPageBtn.classList.remove("hint-pulse"), 6000);
  }
  // Continue with what they were doing (request, add a book…), else My page.
  if (next) next();
  else openMyPage();
}

async function logoutMember() {
  if (db && currentUser) {
    try {
      await withTimeout(deleteDoc(doc(db, "artifacts", appId, "public", "data", "member_sessions", currentUser.uid)));
    } catch (err) {
      console.error("Log out error:", err?.code, err?.message, err);
    }
  }
  setCurrentMember(null);
  showToast(t("logout_title"), t("logout_msg"));
}

// Header button: "Log in" or "My page" with the number of new notifications.
function onMemberNavClick() {
  if (currentMember) openMyPage();
  else openModal("login-modal");
}

function renderMemberNav() {
  const label = currentMember ? t("nav_my_page") : t("nav_login");
  const count = currentMember ? newNotificationCount() : 0;
  document.body.classList.toggle("is-member", Boolean(currentMember));
  // "My books" is for logged-in members only: back to All after Log out.
  if (!currentMember && activeTierFilter === "mine") setTierFilter("all");
  renderLoginTicker();
  renderShelfAddBtn();
  for (const id of ["member-nav-label"]) {
    const el = document.getElementById(id);
    if (el) el.textContent = label;
  }
  for (const id of ["member-nav-badge"]) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.textContent = String(count);
    el.classList.toggle("hidden", count === 0);
  }
  const navBtn = document.getElementById("member-nav-btn");
  if (navBtn) navBtn.setAttribute("aria-label", count ? `${label} (${count})` : label);
  // On phones these buttons show only their icon, so name them for screen readers.
  document.getElementById("logout-nav-btn")?.setAttribute("aria-label", t("nav_logout"));
  document.getElementById("contact-nav-btn")?.setAttribute("aria-label", t("nav_contact_us"));
}

// Fill the member's ID, email and name into a form they open.
function prefillMemberFields(modalId) {
  if (!currentMember) return;
  const fields = {
    "request-modal": { "req-member-id": currentMember.id, "req-contact": currentMember.email, "req-member-name": currentMember.name },
    "add-book-modal": { "new-member-id": currentMember.id, "new-owner-email": currentMember.email, "new-owner": currentMember.name }
  }[modalId];
  for (const [id, value] of Object.entries(fields || {})) {
    const el = document.getElementById(id);
    if (el && !el.value && value) el.value = value;
  }
}

// ---------- Notifications (shown on My page; the emails still go out) ----------
function seenMap() {
  try {
    return JSON.parse(localStorage.getItem(NOTIF_SEEN_KEY) || "{}") || {};
  } catch {
    return {};
  }
}
function getNotifSeen() {
  return currentMember ? Number(seenMap()[currentMember.id] || 0) : 0;
}
function setNotifSeen(ms) {
  if (!currentMember) return;
  const map = seenMap();
  map[currentMember.id] = ms;
  localStorage.setItem(NOTIF_SEEN_KEY, JSON.stringify(map));
}

function myNotifications() {
  if (!currentMember) return [];
  const items = [];
  for (const r of memberData.ownerRequests) {
    items.push({ kind: r.type === "Waitlist" ? "waitlist" : "request", at: reqTime(r), bookId: String(r.bookId), title: r.bookTitle, request: r, book: bookById(r.bookId) });
    // The member cancelled their request (My requests): it's Available again.
    const cancelledAt = r.type !== "Waitlist" ? toMillisOrNull(r.cancelledAt) : null;
    if (cancelledAt) {
      items.push({ kind: "request_cancelled", at: cancelledAt, bookId: String(r.bookId), title: r.bookTitle, request: r, book: bookById(r.bookId), followUp: true });
    }
  }
  // A member reported that one of my books' status looks wrong (with their
  // note, if any). Who reported it stays with the organizer.
  for (const c of memberData.checkins) {
    const book = bookById(c.bookId);
    if (!book || !memberData.bookIds.has(String(c.bookId))) continue;
    items.push({ kind: "checkin", at: toMillis(c.at), bookId: String(c.bookId), title: book.title, book, note: c.note || "" });
  }
  // After I emailed the requester: "Did you hand it over?" until the book moves on.
  for (const book of myBooks()) {
    if (book.status !== "Requested") continue;
    const req = latestRequestFor(book.id);
    const contactedAt = req ? contactedAtFor(book.id, req) : null;
    if (contactedAt) items.push({ kind: "handover_check", at: contactedAt, bookId: String(book.id), title: book.title, book, request: req, followUp: true });
  }
  // Books I asked for: my request (my own action, never "new"), and what
  // happened to the book after it (handed over / available again).
  for (const r of myBorrowing()) {
    const bookId = String(r.bookId);
    if (memberData.bookIds.has(bookId)) continue;
    const at = reqTime(r);
    items.push({ kind: r.type === "Waitlist" ? "my_waitlist" : "my_request", at, own: true, bookId, title: r.bookTitle, book: bookById(bookId) });
    const book = bookById(bookId);
    const changedAt = book?.lastEventAt ? toMillisOrNull(book.lastEventAt) : null;
    if (r.type === "Waitlist") {
      // Waiting for it: tell me when it's back (with Request now), or that
      // someone else requested it first. A handover to the member who was
      // ahead of me isn't news for me.
      if (book && changedAt && changedAt > at) {
        if (book.status === "Available" && book.lastEvent === "available") {
          items.push({ kind: "my_waitlist_available", at: changedAt, bookId, title: book.title, book });
        } else if (book.status === "Requested" && book.lastEvent === "requested") {
          items.push({ kind: "my_waitlist_missed", at: changedAt, bookId, title: book.title, book });
        }
      }
    } else if (book && changedAt && changedAt > at && (book.lastEvent === "borrowed" || book.lastEvent === "available")) {
      items.push({ kind: book.lastEvent === "borrowed" ? "my_handed_over" : "my_available", at: changedAt, bookId, title: book.title, book });
    }
  }
  return items.sort((a, b) => b.at - a.at);
}

// When a request was made: the server's time (requestedAt) when the record
// has it, else the requester's device time (createdAt, older records). Used
// wherever a request is compared with a book's server-stamped changes.
function reqTime(r) {
  return toMillisOrNull(r?.requestedAt) ?? (Number(r?.createdAt) || 0);
}

// A stored time in ms, or null while the server is still writing it.
function toMillisOrNull(v) {
  if (typeof v === "number") return v;
  if (v && (typeof v.toMillis === "function" || typeof v.seconds === "number")) return toMillis(v);
  return null;
}

function isNewNotification(n, seen) {
  return !n.own && n.at > seen;
}

function newNotificationCount() {
  const seen = getNotifSeen();
  return myNotifications().filter((n) => isNewNotification(n, seen)).length;
}

// ---------- Book history (books/{id}/events) ----------
// Public steps with no personal details, written in the same batch as the
// book change they record (the rules check this). Read for the timeline.
const eventCache = new Map(); // bookId -> { stamp, events, loading }

function newEventId() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function addBookEvent(batch, bookId, type, eventId = newEventId()) {
  batch.set(doc(db, "artifacts", appId, "public", "data", "books", String(bookId), "events", eventId), {
    type,
    at: serverTimestamp()
  });
}

// Changes when the book changes, so its history is loaded again. A server
// time that is still being written has no value yet: it counts as "pending".
function eventStamp(book) {
  const v = book?.lastEventAt;
  const ms = typeof v === "number" ? v : v && (typeof v.toMillis === "function" || typeof v.seconds === "number") ? toMillis(v) : "pending";
  return `${book?.lastEvent || ""}:${ms}`;
}

function cachedEvents(bookId) {
  return eventCache.get(String(bookId))?.events || [];
}

// Load history for these books (again when the book changed), then call onLoaded.
function ensureEvents(bookList, onLoaded) {
  if (!db) return;
  for (const book of bookList) {
    const id = String(book.id);
    const stamp = eventStamp(book);
    const cached = eventCache.get(id);
    if (cached && (cached.stamp === stamp || cached.loading)) continue;
    eventCache.set(id, { stamp, events: cached?.events || [], loading: true });
    getDocs(collection(db, "artifacts", appId, "public", "data", "books", id, "events"))
      .then((snap) => {
        const events = [];
        snap.forEach((d) => {
          const e = d.data();
          events.push({ type: e.type, at: toMillis(e.at) });
        });
        eventCache.set(id, { stamp, events, loading: false });
        onLoaded?.();
      })
      .catch((err) => {
        console.error("Book history load error:", err?.code, err?.message, err);
        eventCache.set(id, { stamp, events: cached?.events || [], loading: false });
      });
  }
}

function progressFor(book) {
  return bookProgress(
    {
      tier: book.tier,
      status: book.status,
      createdAt: book.createdAt ? toMillis(book.createdAt) : null,
      lastEvent: book.lastEvent,
      lastEventAt: book.lastEventAt ? toMillis(book.lastEventAt) : null
    },
    cachedEvents(book.id)
  );
}

function exactTime(ms) {
  return new Date(ms).toLocaleString(currentLang === "ja" ? "ja-JP" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
}

// The four-step timeline: listed, requested, handed over, returned / passed along.
function progressStepsHtml(book) {
  const { steps, lastRound } = progressFor(book);
  const items = steps
    .map((s) => {
      const cls = s.current ? "is-current" : s.done ? "is-done" : "";
      const when = s.at ? `<span class="step-time" title="${escapeHtml(exactTime(s.at))}">${escapeHtml(timeAgo(s.at))}</span>` : "";
      const contacted = s.contactedAt
        ? `<span class="step-time step-contacted" title="${escapeHtml(exactTime(s.contactedAt))}">✉ ${escapeHtml(t("step_contacted"))}</span>`
        : "";
      return `<li class="${cls}"><span class="step-dot" aria-hidden="true"></span><span class="step-label">${escapeHtml(t(`step_${s.key}`))}</span>${when}${contacted}</li>`;
    })
    .join("");
  // After a return / pass-along the book is listed again; say when that was.
  const note = lastRound
    ? `<p class="text-[11px] text-sepia mt-2">${escapeHtml(fillTemplate(t(lastRound.key === "passed_along" ? "progress_relisted_pass" : "progress_relisted_lend"), { when: lastRound.at ? timeAgo(lastRound.at) : "" }))}</p>`
    : "";
  return `<ol class="progress-steps" aria-label="${escapeHtml(t("progress_title"))}">${items}</ol>${note}`;
}

function historyHtml(book) {
  const events = [...cachedEvents(book.id)].sort((a, b) => b.at - a.at);
  if (!events.length) return `<p class="text-[11px] text-sepia">${escapeHtml(t("progress_no_history"))}</p>`;
  return `<ul class="progress-history">${events
    .map((e) => `<li><span>${escapeHtml(t(`ev_${e.type}`))}</span><span class="text-sepia" title="${escapeHtml(exactTime(e.at))}">${escapeHtml(timeAgo(e.at))}</span></li>`)
    .join("")}</ul>`;
}

// Public "Progress" view from a book card.
let progressBookId = "";
function openProgressModal(bookId) {
  const book = books.find((b) => String(b.id) === String(bookId));
  if (!book) return;
  progressBookId = String(book.id);
  renderProgressModal();
  openModal("progress-modal");
  ensureEvents([book], renderProgressModal);
}

function renderProgressModal() {
  const body = document.getElementById("progress-body");
  const book = books.find((b) => String(b.id) === progressBookId);
  if (!body || !book) return;
  document.getElementById("progress-modal-title").textContent = book.title;
  document.getElementById("progress-modal-meta").textContent = `${book.city || ""} · ${t("card_shared_by")} ${book.owner || ""}`;
  body.innerHTML = `
    ${progressStepsHtml(book)}
    <h4 class="text-xs font-semibold text-ink mt-5 mb-2">${escapeHtml(t("progress_history"))}</h4>
    ${historyHtml(book)}`;
}

// ---------- My page ----------
function openMyPage(tab, focusBookId = "") {
  if (!currentMember) {
    openModal("login-modal");
    return;
  }
  // My books starts again from the first page, or from the page that holds
  // the book the member came for ("Manage in My page" on a shelf card).
  myPages.books = myPages.reqs = myPages.favs = 1;
  notifSeenBefore = getNotifSeen();
  confirmDeleteId = "";
  confirmCancelId = "";
  emailAskBookId = "";
  myTab = MY_TABS.includes(tab) ? tab : tab ? "notifications" : newNotificationCount() > 0 ? "notifications" : "books";
  openModal("my-page-modal");
  showMyTab(myTab, focusBookId);
}

const MY_TABS = ["notifications", "books", "requests", "favorites"];

// Switch tab; with a book, open the page of the list that holds it, scroll
// to it and highlight it for a moment (a shelf card's "Manage in My page",
// or "Progress" on a notification about a book I asked for).
function showMyTab(tab, focusBookId = "") {
  myTab = tab;
  const id = String(focusBookId || "");
  if (id && tab === "books") {
    const idx = myBooksSorted().findIndex((b) => String(b.id) === id);
    if (idx >= 0) myPages.books = Math.floor(idx / MY_PAGE_SIZE) + 1;
  } else if (id && tab === "requests") {
    const idx = myRequestsSorted().findIndex((x) => String(x.r.bookId) === id);
    if (idx >= 0) myPages.reqs = Math.floor(idx / MY_PAGE_SIZE) + 1;
  }
  myFocusId = id;
  clearTimeout(myFocusTimer);
  renderMyPage();
  if (!id) return;
  focusedMyCard()?.scrollIntoView?.({ block: "center" });
  myFocusTimer = setTimeout(() => {
    myFocusId = "";
    focusedMyCard()?.classList.remove("is-focus");
  }, 2400);
}

// The highlighted card (kept through re-renders while the history loads).
let myFocusId = "";
let myFocusTimer;
function focusedMyCard() {
  if (!myFocusId) return null;
  return [...document.querySelectorAll("#my-panel [data-my-book], #my-panel [data-my-req]")].find(
    (x) => (x.dataset.myBook || x.dataset.myReq) === myFocusId
  );
}

function setMyTab(tab) {
  showMyTab(tab);
}

function isMyPageOpen() {
  const el = document.getElementById("my-page-modal");
  return Boolean(el && !el.classList.contains("hidden"));
}

function bookById(id) {
  return books.find((b) => String(b.id) === String(id));
}

function myBooks() {
  return books.filter((b) => memberData.bookIds.has(String(b.id)));
}

// My books, a page at a time: books that need the member (asked for, then
// lent out) first, then Available ones, newest first within each group.
// My page lists (My books, My requests, Favourites): 6 a page, with page
// numbers when there are more than 6.
const MY_PAGE_SIZE = 6;
const myPages = { books: 1, reqs: 1, favs: 1 };

// This page of a My page list, and its page numbers (empty for one page).
function myPageSlice(key, all) {
  const total = Math.ceil(all.length / MY_PAGE_SIZE);
  myPages[key] = Math.min(Math.max(1, myPages[key]), Math.max(1, total));
  const p = myPages[key];
  return {
    list: all.slice((p - 1) * MY_PAGE_SIZE, p * MY_PAGE_SIZE),
    pager: total > 1 ? `<div class="mt-5 text-center">${pagerHtml(key, p, total, all.length, MY_PAGE_SIZE)}</div>` : ""
  };
}
const MY_BOOKS_ORDER = { Requested: 0, Borrowed: 1 };
function myBooksSorted() {
  return myBooks()
    .map((b, i) => ({ b, i }))
    .sort((x, y) => (MY_BOOKS_ORDER[x.b.status] ?? 2) - (MY_BOOKS_ORDER[y.b.status] ?? 2) || x.i - y.i)
    .map((x) => x.b);
}

// One entry per book I asked for: my latest request for it.
function myBorrowing() {
  const latest = new Map();
  for (const r of memberData.myRequests) {
    const prev = latest.get(String(r.bookId));
    if (!prev || reqTime(r) > reqTime(prev)) latest.set(String(r.bookId), r);
  }
  // Cancelled or taken off the list (My requests): the book is gone from both
  // My requests and my notifications.
  return [...latest.values()].filter((r) => !r.cancelledAt).sort((a, b) => reqTime(b) - reqTime(a));
}

function latestRequestFor(bookId) {
  return memberData.ownerRequests
    .filter((r) => String(r.bookId) === String(bookId) && r.type !== "Waitlist" && !r.cancelledAt)
    .sort((a, b) => reqTime(b) - reqTime(a))[0];
}

function statusLabel(status) {
  return status === "Available" ? t("status_available_label") : status === "Requested" ? t("status_requested_label") : t("status_borrowed_label");
}

function myBookHead(book, withWaitlist = true) {
  const stamp = book.tier === "pass-along"
    ? `<span class="stamp-pass">${escapeHtml(t("filter_pass"))}</span>`
    : `<span class="stamp-lend">${escapeHtml(t("filter_lend"))}</span>`;
  return `
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        ${stamp}
        <h4 class="book-title mt-1.5">${escapeHtml(book.title)}</h4>
        <p class="text-xs text-sepia mt-0.5">${escapeHtml(t("card_by"))} ${escapeHtml(book.author)} · ${escapeHtml(statusLabel(book.status))}</p>
      </div>
      ${withWaitlist ? waitlistChip(book) : ""}
    </div>`;
}

// Members waiting for one of my books: each member's latest entry for the
// book is a waitlist entry (a later request of theirs takes them off).
// Owners see names only, so members are told apart by name.
function waitlistFor(bookId) {
  const latest = new Map();
  for (const r of memberData.ownerRequests) {
    if (String(r.bookId) !== String(bookId)) continue;
    const who = String(r.requesterName || r.id).trim().toLowerCase();
    const prev = latest.get(who);
    if (!prev || reqTime(r) > reqTime(prev)) latest.set(who, r);
  }
  // A member who left the waitlist (My requests) isn't waiting any more.
  return [...latest.values()].filter((r) => r.type === "Waitlist" && !r.cancelledAt);
}

function waitlistChip(book) {
  const list = waitlistFor(book.id);
  const names = list.map((r) => r.requesterName || t("member_fallback")).join(", ");
  return `<span class="my-waitlist${list.length ? " has-wait" : ""}" data-waitlist-count="${list.length}"${names ? ` title="${escapeHtml(names)}"` : ""}>${escapeHtml(fillTemplate(t("my_waitlist_count"), { n: String(list.length) }))}</span>`;
}

function myActionBtn(action, bookId, labelKey, primary = false) {
  return `<button type="button" data-my-action="${action}" data-book-id="${escapeHtml(bookId)}" class="${primary ? "book-btn-primary" : "book-btn-secondary"} cursor-pointer">${escapeHtml(t(labelKey))}</button>`;
}

// Delete, at the bottom of each of my books. Only while the book is
// Available (nobody has asked for it or has it), and only after a second tap
// on "Yes, delete".
let confirmDeleteId = "";
function myDeleteHtml(book) {
  const id = String(book.id);
  if (book.status !== "Available") {
    return `<p class="my-delete-row text-[11px] text-sepia">${escapeHtml(t("my_delete_when_available"))}</p>`;
  }
  if (confirmDeleteId === id) {
    return `<div class="my-delete-row my-delete-confirm" role="alert">
        <p class="text-xs text-ink">${escapeHtml(fillTemplate(t("my_delete_confirm"), { title: book.title }))}</p>
        <div class="flex flex-wrap gap-2 mt-2">
          <button type="button" data-my-action="delete-yes" data-book-id="${escapeHtml(id)}" class="my-btn-danger cursor-pointer">${escapeHtml(t("my_delete_yes"))}</button>
          <button type="button" data-my-action="delete-cancel" data-book-id="${escapeHtml(id)}" class="book-btn-secondary cursor-pointer">${escapeHtml(t("my_delete_cancel"))}</button>
        </div>
      </div>`;
  }
  return `<div class="my-delete-row"><button type="button" data-my-action="delete" data-book-id="${escapeHtml(id)}" class="my-btn-delete cursor-pointer">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>${escapeHtml(t("my_delete_btn"))}</button></div>`;
}

// Removes my book from the shelf in one batch: the book, its private
// contacts record and its history, plus an entry in the organizer's
// Deleted Books log (the rules require all of these together).
async function deleteMyBook(book) {
  const id = String(book.id);
  const events = await withTimeout(getDocs(collection(db, "artifacts", appId, "public", "data", "books", id, "events")));
  const batch = writeBatch(db);
  batch.set(doc(db, "artifacts", appId, "public", "data", "deletions", `${id}_owner`), {
    bookId: id,
    title: book.storedTitle ?? book.title ?? "",
    author: book.author || "",
    tier: book.tier || "",
    owner: book.owner || "",
    ownerEmail: currentMember.email,
    ownerMemberId: currentMember.id,
    lastStatus: book.status || "",
    deletedVia: "My page",
    deletedBy: currentMember.id,
    // deletedAt (this device's clock) sorts the organizer's list; the time
    // shown is the server's, so a wrong phone clock can't block the delete.
    deletedAt: Date.now(),
    deletedAtServer: serverTimestamp()
  });
  events.forEach((d) => batch.delete(doc(db, "artifacts", appId, "public", "data", "books", id, "events", d.id)));
  batch.delete(doc(db, "artifacts", appId, "public", "data", "books", id));
  batch.delete(doc(db, "artifacts", appId, "public", "data", "book_contacts", id));
  await withTimeout(batch.commit());
}

function renderMyBooksPanel() {
  const all = myBooksSorted();
  // History is loaded only for the books on screen.
  const { list, pager } = myPageSlice("books", all);
  ensureEvents(list, renderMyPage);
  if (!all.length) {
    return `<div class="my-empty"><p>${escapeHtml(t("my_books_empty"))}</p>
      <button type="button" onclick="closeModal('my-page-modal'); openModal('add-book-modal')" class="btn btn-primary btn-sm mt-3 cursor-pointer">${escapeHtml(t("shelf_add_btn"))}</button></div>`;
  }
  return list
    .map((book) => {
      const id = String(book.id);
      const req = book.status !== "Available" ? latestRequestFor(id) : null;
      const reqInfo = req
        ? `<p class="text-[11px] text-ink mt-3">${escapeHtml(fillTemplate(t("my_requested_by"), { name: req.requesterName || t("member_fallback") }))}
${requesterEmail(req) ? ` · <a class="text-link" href="mailto:${escapeHtml(requesterEmail(req))}">${escapeHtml(requesterEmail(req))}</a>` : ""}</p>
           <p class="text-[11px] text-sepia mt-0.5">${escapeHtml(req.handoff || "")}${req.station ? ` · ${escapeHtml(req.station)}` : ""}</p>`
        : "";
      let actions = "";
      if (book.status === "Requested") {
        actions = myActionBtn("handed-over", id, "my_btn_handed_over", true) + myActionBtn("fell-through", id, "my_btn_fell_through");
      } else if (book.status === "Borrowed" && book.tier !== "pass-along") {
        actions = myActionBtn("returned", id, "my_btn_returned", true);
      } else if (book.status === "Borrowed") {
        actions = `<p class="text-[11px] text-sepia">${escapeHtml(t("my_hint_pass_borrowed"))}</p>`;
      }
      return `
        <article class="my-card" data-my-book="${escapeHtml(id)}">
          ${myBookHead(book)}
          <div class="mt-3">${progressStepsHtml(book)}</div>
          ${reqInfo}
          ${actions ? `<div class="book-actions mt-3">${actions}</div>` : ""}
          ${myDeleteHtml(book)}
        </article>`;
    })
    .join("") + pager;
}

// When I said I emailed the requester of this request (a "contacted" step
// in the book's history after the request), or null.
function contactedAtFor(bookId, req) {
  const after = reqTime(req);
  const hits = cachedEvents(bookId).filter((e) => e.type === "contacted" && e.at >= after).map((e) => e.at);
  return hits.length ? Math.max(...hits) : null;
}

// A ready-to-send email to the member who asked for my book.
function requesterMailto(book, req) {
  const vars = {
    name: req.requesterName || "",
    title: book.title || req.bookTitle || "",
    owner: currentMember?.name || currentMember?.id || "",
    handoff: req.handoff || "",
    station: req.station && req.station !== "Japan Post Mail" ? ` (${req.station})` : ""
  };
  return `mailto:${encodeURIComponent(requesterEmail(req))}?subject=${encodeURIComponent(fillTemplate(t("mail_req_subject"), vars))}&body=${encodeURIComponent(fillTemplate(t("mail_req_body"), vars))}`;
}

let emailAskBookId = ""; // the book whose "Did you send it?" question is showing

// Request for my book: Email the requester, then confirm it was sent.
function requestNotificationActions(n) {
  const book = n.book;
  const req = n.request;
  // Only while the book is still mine (a Pass Along book I passed on isn't).
  if (n.kind !== "request" || !book || !req || !memberData.bookIds.has(String(book.id))) return "";
  const latest = latestRequestFor(book.id);
  if (book.status !== "Requested" || !latest || latest.id !== req.id) return "";
  const id = escapeHtml(String(book.id));
  const contactedAt = contactedAtFor(book.id, req);
  if (contactedAt) {
    return `<p class="text-[11px] text-ink mt-2">✓ ${escapeHtml(fillTemplate(t("my_contacted_done"), { name: req.requesterName || t("member_fallback"), when: timeAgo(contactedAt) }))}</p>`;
  }
  if (emailAskBookId === String(book.id)) {
    return `<div class="my-ask mt-2" role="group">
        <p class="text-xs text-ink">${escapeHtml(fillTemplate(t("my_email_ask"), { name: req.requesterName || t("member_fallback") }))}</p>
        <div class="flex flex-wrap gap-2 mt-2">
          ${myActionBtn("email-sent", book.id, "my_email_yes", true)}
          ${myActionBtn("email-not-yet", book.id, "my_email_not_yet")}
        </div>
        <p class="text-[11px] text-sepia mt-1.5">${escapeHtml(t("my_email_note"))}</p>
      </div>`;
  }
  // The requester's email is readable only while their request is live; it
  // loads just after the request shows up.
  if (!requesterEmail(req)) return "";
  return `<div class="flex flex-wrap items-center gap-3 mt-2">
      <a href="${escapeHtml(requesterMailto(book, req))}" data-my-action="email" data-book-id="${id}" class="book-btn-primary my-email-btn cursor-pointer">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>${escapeHtml(fillTemplate(t("my_email_btn"), { name: req.requesterName || t("member_fallback") }))}</a>
    </div>`;
}

// "Did you hand it over?" (after emailing) and status checks a member asked
// for: buttons that update the book and its history.
function statusNotificationActions(n) {
  const book = n.book;
  if (!book || !memberData.bookIds.has(String(book.id))) return "";
  const id = String(book.id);
  if (n.kind === "handover_check") {
    return `<div class="book-actions mt-2">${myActionBtn("handed-over", id, "my_btn_handed_over", true)}${myActionBtn("fell-through", id, "my_btn_fell_through")}</div>`;
  }
  if (n.kind !== "checkin") return "";
  // Done once the book changed, or I confirmed it, after the check was asked for.
  const changedAt = toMillisOrNull(book.lastEventAt) || 0;
  const confirmedAt = Math.max(0, ...cachedEvents(id).filter((e) => e.type === "confirmed").map((e) => e.at));
  if (Math.max(changedAt, confirmedAt) > n.at) {
    return `<p class="text-[11px] text-ink mt-2">✓ ${escapeHtml(fillTemplate(t("my_checkin_done"), { status: statusLabel(book.status) }))}</p>`;
  }
  let btns = "";
  if (book.status === "Requested") {
    btns = myActionBtn("handed-over", id, "my_btn_handed_over", true) + myActionBtn("fell-through", id, "my_btn_fell_through");
  } else if (book.status === "Borrowed" && book.tier !== "pass-along") {
    btns = myActionBtn("returned", id, "my_btn_returned", true) + myActionBtn("confirm-still", id, "my_btn_still_borrowed");
  } else if (book.status === "Borrowed") {
    btns = myActionBtn("confirm-still", id, "my_btn_still_with_reader", true);
  } else {
    btns = myActionBtn("confirm-still", id, "my_btn_still_available", true);
  }
  return `<p class="text-[11px] text-sepia mt-2">${escapeHtml(fillTemplate(t("my_checkin_now"), { status: statusLabel(book.status) }))}</p>
    <div class="book-actions mt-2">${btns}</div>`;
}

// Books I asked for: a link to their progress, and for a Pass Along book I
// received, the button to pass it on (I then hold it).
function notificationActions(n) {
  if (n.kind === "request") return requestNotificationActions(n);
  if (n.kind === "handover_check" || n.kind === "checkin") return statusNotificationActions(n);
  if (!n.kind.startsWith("my_") || !n.book) return "";
  if (n.kind === "my_waitlist_available" && n.book.status === "Available") {
    return `<div class="flex flex-wrap items-center gap-3 mt-2">
        ${myActionBtn("request-now", n.bookId, "my_btn_request_now", true)}
        <button type="button" data-my-action="my-req" data-book-id="${escapeHtml(n.bookId)}" class="book-btn-link cursor-pointer">${escapeHtml(t("progress_btn"))} →</button>
      </div>`;
  }
  const id = escapeHtml(n.bookId);
  const latestForBook = myNotifications().find((x) => x.bookId === n.bookId && x.kind.startsWith("my_"));
  const passOn =
    latestForBook?.kind === n.kind && latestForBook?.at === n.at && n.kind === "my_handed_over" && n.book.tier === "pass-along" && n.book.status === "Borrowed"
      ? myActionBtn("pass-on", n.bookId, "my_btn_pass_on", true)
      : "";
  return `<div class="flex flex-wrap items-center gap-3 mt-2">
      ${passOn}
      <button type="button" data-my-action="my-req" data-book-id="${id}" class="book-btn-link cursor-pointer">${escapeHtml(t("progress_btn"))} →</button>
    </div>`;
}

// ---------- My requests ----------
// Books I asked for or am waiting for (my latest entry per book), with the
// book's progress and a button to cancel. Cancelling a request that is still
// waiting for the owner puts the book back to Available; leaving a waitlist
// or removing a request that has ended only changes my own entry.
const MY_REQ_STEPS = new Set(["requested", "handed_over", "returned", "passed_along", "available", "cancelled"]);
const REQ_LIVE_WINDOW_MS = 10 * 60 * 1000; // a request is saved up to this long after the book move
let confirmCancelId = "";

// Where my request stands: live (waiting for the owner), with_me (handed
// over to me), waiting (waitlist), ended (fell through, cancelled by the
// owner, or handed over and back), gone (no longer on the shelf).
function myRequestState(r, book) {
  if (!book) return "gone";
  if (r.type === "Waitlist") return "waiting";
  const at = reqTime(r);
  const changedAt = toMillisOrNull(book.lastEventAt);
  if (book.status === "Requested" && book.lastEvent === "requested") {
    // Still my request if the book's "requested" stamp is mine (the request is
    // saved together with it, or seconds after). A stamp still being saved counts.
    if (changedAt === null || (at >= changedAt && at < changedAt + REQ_LIVE_WINDOW_MS)) return "live";
    return "ended";
  }
  if (book.status === "Borrowed" && changedAt !== null && changedAt > at) {
    // With me if the only step since my request is the handover (no return,
    // and nobody else asked in between).
    const steps = cachedEvents(book.id).filter((e) => e.at > at && MY_REQ_STEPS.has(e.type));
    if (steps.length ? steps.every((e) => e.type === "handed_over") : book.lastEvent === "borrowed") {
      return "with_me";
    }
  }
  return "ended";
}

const MY_REQ_ORDER = { live: 0, with_me: 1, waiting: 2, ended: 3, gone: 4 };
function myRequestsSorted() {
  if (!currentMember) return [];
  return myBorrowing()
    .filter((r) => !memberData.bookIds.has(String(r.bookId)))
    .map((r) => {
      const book = bookById(r.bookId);
      return { r, book, state: myRequestState(r, book) };
    })
    .sort((x, y) => MY_REQ_ORDER[x.state] - MY_REQ_ORDER[y.state] || reqTime(y.r) - reqTime(x.r));
}

function myRequestLine(x) {
  const { r, book, state } = x;
  const when = `<span title="${escapeHtml(exactTime(reqTime(r)))}">${escapeHtml(timeAgo(reqTime(r)))}</span>`;
  const owner = book?.owner || r.owner || t("member_fallback");
  const asked = fillTemplate(t(r.type === "Waitlist" ? "my_req_waitlisted" : "my_req_requested"), { owner: escapeHtml(owner) });
  const stateText =
    state === "waiting" && book?.status === "Available" ? t("my_req_state_waiting_available") : t(`my_req_state_${state}`);
  return `<p class="text-[11px] text-sepia mt-2">${asked} · ${when}</p>
    <p class="my-req-state is-${state} text-xs text-ink mt-1">${escapeHtml(fillTemplate(stateText, { owner }))}</p>`;
}

function myCancelHtml(x) {
  const { r, state } = x;
  const id = String(r.bookId);
  if (state === "with_me") return `<p class="my-delete-row text-[11px] text-sepia">${escapeHtml(t("my_req_cant_cancel"))}</p>`;
  const kind = state === "live" ? "cancel" : state === "waiting" ? "leave" : "remove";
  if (confirmCancelId === id) {
    const title = x.book?.title || r.bookTitle || "";
    return `<div class="my-delete-row my-delete-confirm" role="alert">
        <p class="text-xs text-ink">${escapeHtml(fillTemplate(t(`my_req_${kind}_confirm`), { title, owner: x.book?.owner || r.owner || t("member_fallback") }))}</p>
        <div class="flex flex-wrap gap-2 mt-2">
          <button type="button" data-my-action="req-cancel-yes" data-book-id="${escapeHtml(id)}" class="my-btn-danger cursor-pointer">${escapeHtml(t(`my_req_${kind}_yes`))}</button>
          <button type="button" data-my-action="req-cancel-no" data-book-id="${escapeHtml(id)}" class="book-btn-secondary cursor-pointer">${escapeHtml(t("my_req_keep"))}</button>
        </div>
      </div>`;
  }
  return `<div class="my-delete-row"><button type="button" data-my-action="req-cancel" data-book-id="${escapeHtml(id)}" class="my-btn-delete cursor-pointer">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>${escapeHtml(t(`my_req_${kind}_btn`))}</button></div>`;
}

function renderMyRequestsPanel() {
  const all = myRequestsSorted();
  const { list, pager } = myPageSlice("reqs", all);
  ensureEvents(list.map((x) => x.book).filter(Boolean), renderMyPage);
  if (!all.length) {
    return `<div class="my-empty"><p>${escapeHtml(t("my_req_empty"))}</p>
      <button type="button" onclick="closeModal('my-page-modal'); document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' })" class="btn btn-primary btn-sm mt-3 cursor-pointer">${escapeHtml(t("my_req_browse"))}</button></div>`;
  }
  return (
    list
      .map((x) => {
        const { r, book, state } = x;
        const id = String(r.bookId);
        const head = book
          ? myBookHead(book, false)
          : `<h4 class="book-title">${escapeHtml(r.bookTitle || "")}</h4>`;
        let actions = "";
        if (state === "waiting" && book?.status === "Available") actions = myActionBtn("request-now", id, "my_btn_request_now", true);
        if (state === "with_me" && book?.tier === "pass-along") actions = myActionBtn("pass-on", id, "my_btn_pass_on", true);
        return `
        <article class="my-card" data-my-req="${escapeHtml(id)}">
          ${head}
          ${myRequestLine(x)}
          ${book ? `<div class="mt-3">${progressStepsHtml(book)}</div>` : ""}
          ${actions ? `<div class="book-actions mt-3">${actions}</div>` : ""}
          ${myCancelHtml(x)}
        </article>`;
      })
      .join("") + pager
  );
}

// Cancel my live request (book back to Available, the owner is told), leave
// a waitlist, or take an ended request off my list.
async function cancelMyRequest(bookId) {
  const x = myRequestsSorted().find((y) => String(y.r.bookId) === String(bookId));
  if (!x || !currentMember) return;
  if (isOffline()) {
    showToast(t("my_req_err_title"), t("err_offline"));
    return;
  }
  const { r, book, state } = x;
  const kind = state === "live" ? "cancel" : state === "waiting" ? "leave" : "remove";
  const reqRef = doc(db, "artifacts", appId, "public", "data", "requests", String(r.id));
  document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = true));
  // The owner's view of the request (names only) is marked too, so it drops
  // off their list. Requests from before the private layout may not have
  // one until the organizer's admin page adds it: then cancel without it.
  const save = async (withOwnerView) => {
    const batch = writeBatch(db);
    batch.update(reqRef, { cancelledAt: serverTimestamp() });
    if (withOwnerView) batch.update(doc(db, "artifacts", appId, "public", "data", "owner_requests", String(r.id)), { cancelledAt: serverTimestamp() });
    if (state === "live" && book) {
      // All in one batch (the rules check it): the book is Available again,
      // its history gets a "cancelled" step, and request_cancels/{bookId}
      // names the request, which lets me (not only the owner) move the book.
      batch.update(doc(db, "artifacts", appId, "public", "data", "books", String(book.id)), {
        status: "Available",
        lastEvent: "available",
        lastEventAt: serverTimestamp()
      });
      batch.set(doc(db, "artifacts", appId, "public", "data", "request_cancels", String(book.id)), {
        bookId: String(book.id),
        reqId: String(r.id),
        requesterName: r.requesterName || currentMember.name || "",
        cancelledAt: serverTimestamp()
      });
      addBookEvent(batch, book.id, "cancelled");
    }
    await withTimeout(batch.commit());
  };
  try {
    try {
      await save(true);
    } catch (err) {
      if (err?.code !== "not-found") throw err;
      await save(false);
    }
  } catch (err) {
    console.error("Cancel request error:", err?.code, err?.message, err);
    document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = false));
    const denied = err?.code === "permission-denied";
    const expired = denied && (await loginExpired());
    showToast(t("my_req_err_title"), expired ? t("my_err_relogin") : denied ? t("my_req_err_denied") : saveErrorText(err));
    return;
  }
  confirmCancelId = "";
  r.cancelledAt = Date.now();
  if (state === "live" && book) {
    book.status = "Available";
    book.lastEvent = "available";
    book.lastEventAt = Date.now();
    eventCache.delete(String(book.id));
    renderBooks();
  }
  renderMyPage();
  const title = book?.title || r.bookTitle || "";
  showToast(t(`my_req_${kind}_done_title`), fillTemplate(t(`my_req_${kind}_done_msg`), { title, owner: book?.owner || r.owner || "" }));
  if (state === "live" && book) emailOwnerCancelled(book);
}

// Tell the owner by email that the request was cancelled, and the waitlist
// that the book is available again (best effort; both are also on My page).
// The circle's mail helper sends them: only it can see their addresses.
async function emailOwnerCancelled(book) {
  await callMailHelper("cancelled", { bookId: String(book.id) });
}

// Favourites: the books I starred that are still on the shelf, newest star
// first, each with Request (or Waitlist) and Remove.
function myFavoriteBooks() {
  return [...memberData.favorites.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => bookById(id))
    .filter(Boolean);
}

function renderFavoritesPanel() {
  const all = myFavoriteBooks();
  if (!all.length) return `<div class="my-empty"><p>${escapeHtml(t("my_fav_empty"))}</p></div>`;
  const { list, pager } = myPageSlice("favs", all);
  return list
    .map((book) => {
      const id = String(book.id);
      const stamp = book.tier === "pass-along"
        ? `<span class="stamp-pass">${escapeHtml(t("filter_pass"))}</span>`
        : `<span class="stamp-lend">${escapeHtml(t("filter_lend"))}</span>`;
      return `
        <article class="my-card" data-my-fav="${escapeHtml(id)}">
          ${stamp}
          <h4 class="book-title mt-1.5">${escapeHtml(book.title)}</h4>
          <p class="text-xs text-sepia mt-0.5">${escapeHtml(t("card_by"))} ${escapeHtml(book.author)} · ${escapeHtml(statusLabel(book.status))}</p>
          <p class="text-xs text-sepia mt-0.5">${escapeHtml(book.city)} · ${escapeHtml(t("card_shared_by"))} <span class="text-ink">${escapeHtml(book.owner)}</span></p>
          <div class="book-actions mt-3">${myActionBtn("unfav", id, "fav_remove")}</div>
        </article>`;
    })
    .join("") + pager;
}

function renderNotificationsPanel() {
  const items = myNotifications();
  // History is needed only for my books a notification is about (emailed the
  // requester, status checks) and for books that are asked for.
  const notifIds = new Set(items.map((n) => String(n.bookId)));
  ensureEvents(myBooks().filter((b) => b.status === "Requested" || notifIds.has(String(b.id))), renderMyPage);
  if (!items.length) return `<div class="my-empty"><p>${escapeHtml(t("my_notif_empty"))}</p></div>`;
  return `<p class="text-[11px] text-sepia mb-3">${escapeHtml(t("my_notif_email_note"))}</p><ul class="my-notifs">${items
    .map((n) => {
      const isNew = isNewNotification(n, notifSeenBefore);
      const title = fillTemplate(t(`my_notif_${n.kind}`), { name: n.request?.requesterName || t("member_fallback"), title: n.title || "", owner: n.book?.owner || "" });
      const r = n.followUp ? null : n.request;
      const details = r
        ? `<p class="text-[11px] text-sepia mt-0.5">${[r.handoff, r.station, requesterEmail(r)].filter(Boolean).map((x) => escapeHtml(x)).join(" · ")}</p>`
        : "";
      return `<li class="${isNew ? "is-new" : ""}">
          <div class="flex items-start justify-between gap-3">
            <p class="text-xs text-ink font-medium">${escapeHtml(title)}</p>
            ${isNew ? `<span class="my-new">${escapeHtml(t("my_notif_new"))}</span>` : ""}
          </div>
          ${details}
          ${n.note ? `<p class="text-[11px] text-ink mt-0.5">“${escapeHtml(n.note)}”</p>` : ""}
          <p class="text-[11px] text-sepia mt-0.5" title="${escapeHtml(exactTime(n.at))}">${escapeHtml(timeAgo(n.at))}</p>
          ${notificationActions(n)}
        </li>`;
    })
    .join("")}</ul>`;
}

function renderMyPage() {
  if (!isMyPageOpen() || !currentMember) return;
  document.getElementById("my-name").textContent = currentMember.name || currentMember.id;
  document.getElementById("my-id").textContent = currentMember.id;
  const count = myNotifications().filter((n) => isNewNotification(n, notifSeenBefore)).length;
  document.querySelectorAll("[data-my-tab]").forEach((btn) => {
    const active = btn.dataset.myTab === myTab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  const badge = document.getElementById("my-notif-count");
  if (badge) {
    badge.textContent = String(count);
    badge.classList.toggle("hidden", count === 0);
  }
  // How many books on each of the other tabs (once the lists have loaded).
  const tabCounts = { "my-books-count": myBooks().length, "my-req-count": myRequestsSorted().length, "my-fav-count": myFavoriteBooks().length };
  for (const [id, n] of Object.entries(tabCounts)) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.textContent = String(n);
    el.classList.toggle("hidden", !memberData.loaded || n === 0);
  }
  const panel = document.getElementById("my-panel");
  if (!panel) return;
  if (!memberData.loaded) {
    panel.innerHTML = `<p class="text-xs text-sepia">${escapeHtml(t("my_loading"))}</p>`;
    return;
  }
  panel.innerHTML =
    myTab === "books" ? renderMyBooksPanel()
    : myTab === "requests" ? renderMyRequestsPanel()
    : myTab === "favorites" ? renderFavoritesPanel()
    : renderNotificationsPanel();
  focusedMyCard()?.classList.add("is-focus");
  if (myTab === "notifications") {
    // Seen: clear the header badge (the "New" labels stay while the page is open).
    setNotifSeen(Date.now());
    renderMemberNav();
  }
}

// A save was refused. If this device's login has run out (30 days), log out
// and show the login screen; returns true then. Otherwise the login is fine
// and the refusal had another reason (e.g. the book changed meanwhile).
async function loginExpired() {
  await loadMemberSession();
  if (currentMember) return false;
  openModal("login-modal");
  return true;
}

// Buttons on My page: the logged-in member changes a book's status.
async function onMyPageAction(action, bookId) {
  if (action === "my-req") {
    showMyTab("requests", bookId);
    return;
  }
  if (action === "req-cancel" || action === "req-cancel-no") {
    confirmCancelId = action === "req-cancel" ? String(bookId) : "";
    renderMyPage();
    return;
  }
  if (action === "req-cancel-yes") {
    await cancelMyRequest(bookId);
    return;
  }
  const book = bookById(bookId);
  if (!book || !currentMember) return;
  if (action === "progress") {
    closeModal("my-page-modal");
    openProgressModal(bookId);
    return;
  }
  if (action === "unfav") {
    toggleFavorite(bookId);
    return;
  }
  if (action === "request-now") {
    closeModal("my-page-modal");
    openRequestModal(bookId);
    return;
  }
  if (action === "email" || action === "email-not-yet") {
    // The mail app opens from the link itself; then ask whether it was sent.
    emailAskBookId = action === "email" ? String(bookId) : "";
    setTimeout(renderMyPage, 0);
    return;
  }
  if (action === "email-sent" || action === "confirm-still") {
    if (isOffline()) {
      showToast(t("my_err_title"), t("err_offline"));
      return;
    }
    const type = action === "email-sent" ? "contacted" : "confirmed";
    document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = true));
    try {
      const batch = writeBatch(db);
      addBookEvent(batch, bookId, type);
      await withTimeout(batch.commit());
    } catch (err) {
      console.error("Book step save error:", err?.code, err?.message, err);
      document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = false));
      const denied = err?.code === "permission-denied";
      const expired = denied && (await loginExpired());
      showToast(t("my_err_title"), expired ? t("my_err_relogin") : denied ? t("my_err_denied") : saveErrorText(err));
      return;
    }
    // The book itself doesn't change, so add the step to the loaded history.
    const cached = eventCache.get(String(bookId));
    if (cached) cached.events = [...cached.events, { type, at: Date.now() }];
    else eventCache.set(String(bookId), { stamp: eventStamp(book), events: [{ type, at: Date.now() }], loading: false });
    emailAskBookId = "";
    renderMyPage();
    showToast(
      t(type === "contacted" ? "my_contacted_title" : "my_confirmed_title"),
      fillTemplate(t(type === "contacted" ? "my_contacted_msg" : "my_confirmed_msg"), { title: book.title, status: statusLabel(book.status) })
    );
    return;
  }
  if (action === "delete" || action === "delete-cancel") {
    confirmDeleteId = action === "delete" ? String(bookId) : "";
    renderMyPage();
    return;
  }
  if (action === "delete-yes") {
    if (isOffline()) {
      showToast(t("my_delete_err_title"), t("err_offline"));
      return;
    }
    document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = true));
    try {
      await deleteMyBook(book);
    } catch (err) {
      console.error("Delete my book error:", err?.code, err?.message, err);
      document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = false));
      const denied = err?.code === "permission-denied";
      const expired = denied && (await loginExpired());
      showToast(t("my_delete_err_title"), expired ? t("my_err_relogin") : denied ? t("my_delete_err_denied") : saveErrorText(err));
      return;
    }
    confirmDeleteId = "";
    books = books.filter((b) => String(b.id) !== String(bookId));
    memberData.bookIds.delete(String(bookId));
    renderBooks();
    renderMyPage();
    showToast(t("my_delete_done_title"), fillTemplate(t("my_delete_done_msg"), { title: book.title }));
    return;
  }
  const map = {
    "handed-over": { action: "mark-borrowed", recipientEmail: requesterEmail(latestRequestFor(bookId)) },
    "fell-through": { action: "mark-available" },
    returned: { action: "mark-available" },
    "pass-on": { action: "mark-available" }
  }[action];
  if (!map) return;
  if (isOffline()) {
    showToast(t("my_err_title"), t("err_offline"));
    return;
  }
  document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = true));
  const result = await applyStatusChange({ book, action: map.action, member: currentMember, recipientEmail: map.recipientEmail || "" });
  document.querySelectorAll("[data-my-action]").forEach((b) => (b.disabled = false));
  if (!result.ok) {
    const denied = result.err?.code === "permission-denied";
    const expired = denied && (await loginExpired());
    const msg =
      result.error === "lend_owner_only" ? t("conf_err_lend_owner_only")
      : result.error === "same_status" ? fillTemplate(t("conf_err_same_status"), { status: statusLabel(book.status) })
      : expired ? t("my_err_relogin")
      : denied ? t("my_err_denied")
      : result.error === "connection" ? t("err_connection")
      : saveErrorText(result.err);
    showToast(t("my_err_title"), msg);
    return;
  }
  showToast(
    t("my_status_updated"),
    fillTemplate(t("my_updated_msg"), { title: book.title, status: statusLabel(book.status) }) +
      (result.waitlistNotified ? ` ${fillTemplate(t("my_waitlist_emailed"), { n: String(result.waitlistNotified) })}` : "")
  );
}

const I18N = {
  en: {
    nav_login: "Log in",
    member_fallback: "A member",
    join_popup_close: "Close",
    login_to_use: "Log in to use this",
    login_tip_add: "Log in to add a book",
    login_ticker: "Already a member? Log in to add, request and waitlist books, and track them on My page.",
    login_reason_add: "Please Log in to add a book.",
    login_reason_request: "Please Log in to request this book.",
    login_reason_waitlist: "Please Log in to join the waitlist.",
    login_reason_confirm: "Please Log in to report a book's status.",
    inv_btn_login: "Log in with this ID →",
    nav_my_page: "My page",
    nav_logout: "Log out",
    login_eyebrow: "Members",
    login_title: "Log in to My page",
    login_sub: "Use your Member ID and the email you joined with. My page shows your books, the books you asked for, and new requests for your books.",
    login_btn: "Log in",
    login_shared_hint: "On a shared computer, Log out when you're done.",
    login_not_member: "Not a member yet?",
    login_welcome_title: "Logged in",
    login_welcome_msg: "Welcome back, {name}. You can open My page any time from the My page button at the top.",
    logout_title: "Logged out",
    logout_msg: "You've been logged out on this device.",
    my_eyebrow: "My page",
    my_tab_notifications: "Notifications",
    my_tab_books: "My books",
    my_tab_favorites: "Favourites",
    my_tab_requests: "Requests",
    my_req_empty: "You haven't requested any books yet. Books you request or wait for show up here with their progress.",
    my_req_browse: "Browse the Shelf",
    my_req_requested: "You requested it from {owner}",
    my_req_waitlisted: "You joined the waitlist",
    my_req_state_live: "Waiting for {owner} to arrange the handoff.",
    my_req_state_with_me: "Handed over to you. Enjoy the book!",
    my_req_state_waiting: "You're on the waitlist. We'll let you know when it's available again.",
    my_req_state_waiting_available: "It's available again: request it now (first come, first served).",
    my_req_state_ended: "This request has ended.",
    my_req_state_gone: "This book is no longer on the shelf.",
    my_req_cant_cancel: "It's been handed over to you, so this request can't be cancelled.",
    my_req_cancel_btn: "Cancel request",
    my_req_cancel_confirm: "Cancel your request for “{title}”? It goes back on the shelf as Available and {owner} is told.",
    my_req_cancel_yes: "Yes, cancel request",
    my_req_cancel_done_title: "Request cancelled",
    my_req_cancel_done_msg: "“{title}” is back on the shelf, and {owner} has been told.",
    my_req_leave_btn: "Leave waitlist",
    my_req_leave_confirm: "Leave the waitlist for “{title}”?",
    my_req_leave_yes: "Yes, leave waitlist",
    my_req_leave_done_title: "Left the waitlist",
    my_req_leave_done_msg: "You're no longer waiting for “{title}”.",
    my_req_remove_btn: "Remove from this list",
    my_req_remove_confirm: "Remove “{title}” from My requests?",
    my_req_remove_yes: "Yes, remove",
    my_req_remove_done_title: "Removed",
    my_req_remove_done_msg: "“{title}” is no longer in My requests.",
    my_req_keep: "Keep it",
    my_req_err_title: "Couldn't cancel",
    my_req_err_denied: "This request may have just changed (for example, the owner marked it as handed over). Close My page and open it again; if it still fails, Log in again.",
    my_notif_request_cancelled: "{name} cancelled their request for “{title}”. It's Available again.",
    ev_cancelled: "Request cancelled, available again",
    my_fav_empty: "No favourites yet. Tap the ☆ on any book on the shelf to keep it here.",
    fav_add: "Add to favourites",
    fav_remove: "Remove from favourites",
    fav_added_title: "Added to favourites",
    fav_added_msg: "Find it any time under Favourites on My page.",
    fav_removed_title: "Removed from favourites",
    fav_removed_msg: "It's no longer in your Favourites.",
    fav_error_title: "Couldn't save your favourite",
    conf_own_note: "This is your book. Update its status on My page (My books).",
    conf_own_btn: "Open My page",
    card_my_book: "My book",
    my_waitlist_count: "Waitlist: {n}",
    my_notif_my_waitlist_available: "“{title}” is available again. You were on the waitlist: request it now (first come, first served).",
    my_notif_my_waitlist_missed: "Another member requested “{title}” first. You're still on the waitlist.",
    my_btn_request_now: "Request now",
    my_waitlist_emailed: "We emailed {n} member(s) on the waitlist.",
    step_contacted: "Emailed",
    ev_contacted: "Owner emailed the requester",
    ev_confirmed: "Owner confirmed the status",
    my_notif_handover_check: "Did you hand over “{title}” to {name}?",
    my_email_btn: "Email {name}",
    my_email_ask: "Did you send the email to {name}?",
    my_email_yes: "Yes, I sent it",
    my_email_not_yet: "Not yet",
    my_email_note: "The site can't see your mail app, so tap Yes once it's sent. It's added to the book's progress.",
    my_contacted_done: "You emailed {name} · {when}",
    my_contacted_title: "Saved",
    my_contacted_msg: "“{title}”: noted that you emailed the requester. Let us know here when you hand it over.",
    my_checkin_now: "It shows as {status} now. Is that right?",
    my_checkin_done: "Confirmed: {status}",
    my_btn_still_available: "Yes, still available",
    my_btn_still_borrowed: "Still borrowed",
    my_btn_still_with_reader: "Yes, still with the reader",
    my_confirmed_title: "Status confirmed",
    my_confirmed_msg: "“{title}” stays {status}.",
    mail_req_subject: "Book & Chai: your request for “{title}”",
    mail_req_body: "Hi {name},\n\nThanks for requesting “{title}” on Book & Chai.\nYou chose: {handoff}{station}.\n\nWhen and where works for you?\n\n{owner}",
    my_delete_btn: "Delete this book",
    my_delete_confirm: "Delete “{title}” from the shelf? This can't be undone.",
    my_delete_yes: "Yes, delete",
    my_delete_cancel: "Cancel",
    my_delete_when_available: "You can delete this book once it's back and Available.",
    my_delete_done_title: "Book deleted",
    my_delete_done_msg: "“{title}” is no longer on the shelf.",
    my_delete_err_title: "Couldn't delete",
    my_delete_err_denied: "Only the member who listed this book can delete it, and only while it's Available. If you just logged in, try again; otherwise Log in again.",
    card_manage_mine: "Manage in My page",
    my_loading: "Loading…",
    my_notif_empty: "No notifications yet. When someone requests one of your books, it shows up here.",
    my_notif_email_note: "Requests for your books and updates on books you asked for. Requests also arrive by email.",
    my_notif_request: "{name} requested “{title}”",
    my_notif_waitlist: "{name} joined the waitlist for “{title}”",
    my_notif_checkin: "A member asked the circle to check the status of “{title}”",
    my_notif_new: "New",
    my_notif_my_request: "You requested “{title}” from {owner}",
    my_notif_my_waitlist: "You joined the waitlist for “{title}”",
    my_notif_my_handed_over: "“{title}” was marked as handed over",
    my_notif_my_available: "“{title}” is available again",
    my_books_empty: "You haven't listed any books yet.",
    my_requested_by: "Requested by {name}",
    my_btn_handed_over: "Mark as handed over",
    my_btn_fell_through: "Request fell through: make available",
    my_btn_returned: "Mark as returned",
    my_btn_pass_on: "I've finished: pass it to the next reader",
    my_hint_pass_borrowed: "When the reader finishes, they mark it Available on their My page and become its holder.",
    my_status_updated: "Status updated",
    my_updated_msg: "“{title}” is now {status}.",
    my_err_title: "Couldn't update",
    my_err_relogin: "Your login has expired. Please Log in again.",
    my_err_denied: "This change wasn't allowed. The book may have changed in the meantime: reload the page and try again.",
    my_member_id: "Member ID",
    progress_btn: "Progress",
    progress_title: "Book progress",
    progress_history: "History",
    progress_no_history: "No history recorded yet. Steps are recorded from now on.",
    progress_relisted_lend: "Returned {when} and listed again for the next reader.",
    progress_relisted_pass: "Passed along {when} and listed again for the next reader.",
    step_listed: "Listed",
    step_requested: "Requested",
    step_handed_over: "Handed over",
    step_returned: "Returned",
    step_passed_along: "Passed along",
    ev_listed: "Listed on the shelf",
    ev_requested: "Requested",
    ev_waitlisted: "Someone joined the waitlist",
    ev_handed_over: "Handed over",
    ev_returned: "Returned to the owner",
    ev_passed_along: "Passed along to the next reader",
    ev_available: "Request fell through, available again",
    ev_checkin: "Status check requested",
    nav_menu: "Menu",
    nav_two_tier: "Two-Tier Shelf",
    nav_bookshelf: "Bookshelf",
    nav_book_care: "Book Care",
    nav_mail: "Mail & Handoff",
    nav_contact: "Contact",
    nav_contact_us: "Contact us",
    nav_invite: "Join the Circle →",
    nav_how: "How it works",
    nav_faq: "FAQ",
    hero_member_q: "Already a member?",
    video_caption: "Watch: Book & Chai in 30 seconds",
    video_play: "Play the Book & Chai video",
    video_soon_badge: "Video coming soon",
    video_soon_title: "Meet Book & Chai",
    video_soon_sub: "A short animated story about our reading circle, in English and Japanese.",
    how_eyebrow: "How it works",
    how_title: "Three steps to your next book",
    how_1_title: "Join the Circle",
    how_1_desc: "Tell us a little about yourself and get your Member ID straight away. It's free.",
    how_2_title: "List a book",
    how_2_desc: "Add a book you've finished. Choose Pass Along to give it away, or Lend for a 30-day loan.",
    how_3_title: "Borrow & hand off",
    how_3_desc: "Request a book and meet at a station, or receive it by Japan Post. The reader pays postage.",
    covers_credit_label: "Book covers:",
    card_by: "by",
    card_shared_by: "Shared by",
    faq_title: "Frequently asked questions",
    faq_1_q: "Is it free to join?",
    faq_1_a: "Yes. Membership is free. The only cost is postage when a book is mailed, and the person receiving the book pays it.",
    faq_2_q: "Who can join?",
    faq_2_a: "Anyone living in Japan who loves reading in English. We welcome every open-minded reader, wherever they're from.",
    faq_3_q: "How do I borrow a book?",
    faq_3_a: "Find a book on the shelf and press Request. Enter your Member ID and email, and the owner gets your request so you can arrange a station handoff or Japan Post delivery.",
    faq_4_q: "What's the difference between Pass Along and Lend?",
    faq_4_a: "Pass Along books are yours to keep or pass on to the next reader. Lend books are a 30-day loan and go back to the owner in the same condition.",
    faq_5_q: "What if I need more time with a Lend book?",
    faq_5_a: "Message the owner before the 30 days are up. If nobody is waiting for the book, they can usually extend the loan.",
    faq_6_q: "How does mailing work?",
    faq_6_a: "We use flat-rate Japan Post envelopes such as Click Post, Smart Letter and Letter Pack Light. The Mail & Handoff guide explains the options and how the receiver pays.",
    faq_intro: "Everything you need to know about joining, borrowing and sending books.",
    faq_more_desc: "Send us a message and we'll get back to you.",
    faq_more: "Still have a question?",
    faq_contact: "Contact us →",
    cta_title: "Your next English book is closer than you think.",
    cta_desc: "Join free, list one book, and start borrowing from readers across Japan.",
    footer_explore_heading: "Explore",
    hero_title: "Share English books across Japan.",
    hero_subtitle: "English books are hard to find in Japan. Book & Chai is a small, friendly circle of readers who lend and pass along the books they love, by station handoff or Japan Post.",
    hero_cta_browse: "Browse the Shelf",
    hero_cta_add: "Add a book →",
    hero_btn_add: "+ Add a book",
    hero_cta_join: "Join the Circle",
    tier_eyebrow: "How Sharing Works",
    tier_title: "The Two-Tier Shelf",
    tier_intro: "Owners choose one of two stamps when listing so casual paperbacks circulate freely while cherished editions return home intact.",
    tier_pass_badge: "Pass Along",
    tier_pass_heading: "Keep or re-list freely",
    tier_pass_desc: "A permanent handoff for finished paperbacks. No return deadline—keep it on your shelf or pass it along to the next reader in Japan.",
    tier_lend_badge: "Lend · 30 Days",
    tier_lend_heading: "Return in original condition",
    tier_lend_desc: "A 30-day loan for hardcovers, tech books, and personal favorites. Strict bookmarks-only care; renewable if nobody is waiting.",
    shelf_eyebrow: "Live Catalog",
    shelf_title: "Community Bookshelf",
    shelf_add_btn: "+ Add Book",
    filter_all: "All",
    filter_pass: "Pass Along",
    filter_lend: "Lend · 30d",
    filter_lend_short: "Lend",
    filter_mine: "My books",
    search_placeholder: "Search title, author, city...",
    status_all: "All Status",
    status_available: "Available",
    status_requested: "Requested",
    status_borrowed: "Borrowed",
    empty_title: "No books on the shelf yet — click + Add Book to share the first one.",
    empty_reset: "Reset filters",
    pledge_eyebrow: "Book Care & Etiquette",
    pledge_title: "The Book Lovers’ Pledge",
    pledge_1_title: "1. Bookmarks Only",
    pledge_1_desc: "Never fold page corners or crack spines flat. Use a bookmark for every session.",
    pledge_2_title: "2. Dry & Chai-Safe",
    pledge_2_desc: "Carry and mail books in a protective sleeve, and keep drinks safely aside while reading.",
    pledge_3_title: "3. 30-Day Return Check-In",
    pledge_3_desc: "Return Lend books within 30 days, or check in early with the owner if you need extra time.",
    pledge_4_title: "4. Quick Handoff Photo",
    pledge_4_desc: "Share a cover snapshot at handoff so condition stays clear and effortless for everyone.",
    mail_summary_eyebrow: "Postage Paid by Receiver",
    mail_summary_title: "Mail & Handoff Across Japan",
    mail_summary_desc: "Free same-city station handoffs, or nationwide flat-rate Japan Post envelopes (Click Post, Smart Letter, Letter Pack Light).",
    mail_summary_btn: "View Postage & Mail Guide ↗",
    footer_tagline: "An English reading circle across Japan, open to every book lover, sharing books by station handoff or flat-rate Japan Post mail.",
    footer_contact_heading: "Contact",
    footer_contact_link: "Contact Us",
    footer_copy: "Book & Chai — Reading Circle Across Japan",
    footer_note: "Invite-only community · Handle every page with care.",
    status_available_label: "Available",
    status_requested_label: "Requested · Pending Handoff",
    status_borrowed_label: "Borrowed",
    action_request: "Request →",
    action_waitlist: "Waitlist →",
    action_confirm: "Report status",
    req_eyebrow_request: "Request Book",
    req_eyebrow_waitlist: "Join Waitlist",
    req_label_id: "Member Invite ID *",
    req_label_name: "Your Name *",
    req_ph_name: "Your full name",
    req_label_contact: "Registered Email ID *",
    req_ph_contact: "you@example.com",
    req_label_handoff: "Handoff Preference *",
    req_opt_station: "Local Station Handoff (Free)",
    req_opt_clickpost: "Japan Post Mail: Click Post (¥185 · Receiver Pays)",
    req_opt_smartletter: "Japan Post Mail: Smart Letter (¥210 · Receiver Pays)",
    req_opt_letterpack: "Japan Post Mail: Letter Pack Light (¥430 · Receiver Pays)",
    req_postal_note: "Flat-rate Japan Post envelopes are sender-prepaid—receiver reimburses postage via PayPay or sends a Click Post PDF label.",
    req_label_station: "City / Nearest Station *",
    req_ph_station: "e.g., Yokohama Station, Shibuya, Umeda",
    req_pledge_check: "I agree to the Book Lovers’ Pledge (bookmarks only, dry & chai-safe, and timely return/handoff).",
    req_btn_request: "Submit Book Request",
    req_btn_waitlist: "Join Waitlist",
    req_sent_badge: "Request Logged · Check Your Inbox",
    req_sent_hint: "We’ve sent a copy of your request details to your email—please check your inbox (and spam folder just in case). The owner will email you to arrange the handover of the book.",
    req_btn_done: "Done",
    add_eyebrow: "Share With Circle",
    add_title: "Add a Book to the Shelf",
    add_label_id: "Member Invite ID *",
    add_get_id_link: "Need an ID? Join the Circle →",
    inline_join_link: "Join the Circle →",
    add_ph_id: "BC-XXXX-000",
    add_label_title: "Book Title *",
    add_ph_title: "Enter book title",
    add_label_author: "Author *",
    add_ph_author: "Enter author name",
    add_label_tier: "Shelf Tier *",
    add_opt_pass: "Pass Along",
    add_opt_lend: "Lend · 30 Days",
    add_label_city: "Your City / Hub *",
    add_ph_city: "e.g., Yokohama / Nationwide",
    add_label_owner: "Your Name *",
    add_ph_owner: "Your display name",
    add_label_email: "Registered Email ID *",
    add_ph_email: "you@example.com",
    add_label_note: "Short Note & Condition",
    add_ph_note: "e.g., Paperback, clean copy — happy to ship nationwide.",
    add_btn_submit: "Publish to Bookshelf",
    err_member_not_found: "Member not found. Please Join the Circle first:",
    inv_err_exists: "We couldn't create a new Member ID with this email. If you've joined before, please use the Member ID from your original welcome email. Need help?",
    inv_err_unavailable: "We couldn't complete your registration right now. Please try again in a moment.",
    inv_err_save_failed: "We couldn't complete your registration right now. Please let us know:",
    inv_warn_record_failed: "Your Member ID is active, but your details didn't reach the organizer. Please send us your ID:",
    err_save_failed: "We couldn't save this right now. Nothing was changed — please try again in a moment.",
    req_warn_log_failed: "The organizer's copy of this request couldn't be saved. Please let us know:",
    err_offline: "You seem to be offline. Please check your internet connection and try again.",
    act_just_now: "just now",
    share_published: "“{title}” is now on the shelf.",
    share_invite: "Help the circle grow: share your book with friends who love English books. The link opens straight to it.",
    share_text: "I just shared “{title}” on Book & Chai, an English book-sharing circle across Japan. Take a look:",
    share_copy: "Copy link",
    share_native: "Share…",
    share_add_another: "Add another book",
    share_done: "Done",
    shelf_show_more: "Show {n} more · {total} books",
    shelf_range: "Books {from}–{to} of {total}",
    shelf_pages_label: "Bookshelf pages",
    shelf_page_label: "Page {n}",
    shelf_prev: "Previous page",
    shelf_next: "Next page",
    share_card_btn: "Copy link to share",
    share_card_copied_title: "Link copied",
    share_card_copied_msg: "The book's link is copied to your clipboard. Paste it anywhere to share.",
    share_copied_title: "Link copied",
    share_banner: "A friend shared “{title}” (from {owner}) with you. Book & Chai is a small circle of readers sharing English books across Japan. Members can borrow books like this one.",
    share_banner_join: "Join the Circle →",
    act_listed: "Added",
    act_requested: "Requested",
    act_waitlisted: "Waitlist joined",
    act_borrowed: "Handed over",
    act_available: "Available again",
    err_connection: "We couldn't reach the server to check your Member ID. Please check your connection and try again.",
    err_timeout: "The connection is too slow or was interrupted. Please reload the page and try again.",
    contact_link: "Contact us →",
    contact_prefill_join_exists: "I tried to join with {email}, but the site said it couldn't create a new Member ID.",
    contact_prefill_join_failed: "I tried to join with {email}, but the registration couldn't be completed.",
    contact_prefill_record_failed: "My Member ID {id} is active, but my registration details didn't reach the organizer.",
    contact_prefill_request_log: "I requested \"{title}\" with Member ID {id}. The request went through, but the organizer's copy couldn't be saved.",
    err_member_email_mismatch: "This email does not match the registered Member Invite ID.",
    inv_eyebrow: "Closed-Circle Entry",
    inv_title: "Join the Circle",
    inv_subtitle: "Receive your Member Invite ID immediately so you can list and borrow books across Japan.",
    inv_issued_label: "Your Member Invite ID",
    inv_btn_copy: "Copy ID",
    inv_issued_note: "We’ve sent a copy of your Member Invite ID to your email—please check your inbox (and spam folder just in case).",
    inv_btn_add_now: "List Your First Book Now →",
    inv_label_name: "Full Name *",
    inv_ph_name: "Your full name",
    inv_label_email: "Email ID *",
    inv_ph_email: "you@example.com",
    inv_label_phone: "Phone Number *",
    inv_ph_phone: "090-0000-0000",
    inv_label_city: "City / Prefecture in Japan *",
    inv_ph_city: "e.g., Yokohama, Tokyo, Osaka, Fukuoka...",
    inv_label_vouch: "Vouched By or Short Intro *",
    inv_ph_vouch: "Friend who referred you, or a short note about what you enjoy reading",
    inv_label_book: "1–2 English Books You’d Love to Share (Optional)",
    inv_ph_book: "List 1–2 English book titles you can share",
    inv_btn_submit: "Generate Member ID & Join",
    conf_eyebrow: "Report status",
    conf_meta: "Shared by {owner} · The shelf shows: {status}",
    conf_intro: "Does this book's status look wrong? Let the owner and the organizer know, and they'll check it.",
    conf_note_label: "What looks wrong? (optional)",
    conf_note_ph: "For example: it says Available, but I think it was lent out last week.",
    conf_footer: "To change the status of your own book, use My page.",
    conf_btn_submit: "Send report",
    conf_err_lend_owner_only: "Only the original book owner (matching owner Member ID & Email) can update status for Lend books.",
    conf_err_same_status: "This book is already {status}, so there's nothing to change.",
    req_err_just_taken: "Another member requested this book just now. Close this and tap Waitlist on the book to be next in line.",
    conf_checkin_logged: "Thanks. The owner and the organizer will check this book's status.",
    conf_checkin_title: "Report sent",
    req_toast_request_title: "Request sent",
    req_toast_request_msg: "Your request for “{title}” is with the owner. They'll email you to arrange the handoff.",
    req_toast_waitlist_title: "Added to the waitlist",
    req_toast_waitlist_msg: "You're on the waitlist for “{title}”. We'll email you when it's available again.",
    req_email_failed: "Note: the automatic email couldn't be sent ({reason}). Your request is saved.",
    inv_email_failed: "Note: the automatic email couldn't be sent ({reason}). Please copy your ID above.",
    mail_eyebrow: "Postage Paid by Receiver",
    mail_title: "Mail & Handoff Across Japan",
    mail_intro: "Free at a station in the same city. Anywhere else in Japan, the book goes by flat-rate Japan Post and the reader pays the postage.",
    mail_cp_name: "Click Post",
    mail_sl_name: "Smart Letter",
    mail_lp_name: "Letter Pack Light",
    mail_cp_desc: "Up to 3 cm · Tracked",
    mail_sl_desc: "A5, up to 2 cm · No printer needed",
    mail_lp_desc: "A4, up to 3 cm · Tracked",
    mail_how_title: "How to pay the postage",
    mail_paypay_desc: "The sender posts the book, and you pay them back by PayPay or bank transfer.",
    mail_pdf_desc: "Or buy a Click Post label yourself and send the PDF to the sender.",
    contact_eyebrow: "Get in Touch",
    contact_title: "Contact Book & Chai",
    contact_subtitle: "Have a question about book sharing, postage, or joining the circle? Send us a note directly.",
    contact_name_label: "Your Name *",
    contact_name_ph: "Your full name",
    contact_email_label: "Your Email *",
    contact_email_ph: "you@example.com",
    contact_topic_label: "Topic",
    contact_topic_general: "General Question",
    contact_topic_handoff: "Book Handoff or Postage Help",
    contact_topic_collab: "Local Reading Meetup / Collaboration",
    contact_topic_other: "Other",
    contact_msg_label: "Message *",
    contact_msg_ph: "How can we help?",
    contact_btn_submit: "Send Message"
  },
  ja: {
    nav_login: "ログイン",
    member_fallback: "メンバー",
    join_popup_close: "閉じる",
    login_to_use: "ログインすると使えます",
    login_tip_add: "ログインして本を登録",
    login_ticker: "すでにメンバーの方は、ログインして本の登録・リクエスト・順番待ちができ、マイページで状況も確認できます。",
    login_reason_add: "本を登録するにはログインしてください。",
    login_reason_request: "この本をリクエストするにはログインしてください。",
    login_reason_waitlist: "順番待ちに登録するにはログインしてください。",
    login_reason_confirm: "ステータスを報告するにはログインしてください。",
    inv_btn_login: "このIDでログイン →",
    nav_my_page: "マイページ",
    nav_logout: "ログアウト",
    login_eyebrow: "メンバー",
    login_title: "マイページにログイン",
    login_sub: "メンバーIDと登録したメールアドレスを入力してください。マイページでは、登録した本、リクエストした本、あなたの本へのリクエストを確認できます。",
    login_btn: "ログイン",
    login_shared_hint: "共用のパソコンでは、使い終わったらログアウトしてください。",
    login_not_member: "まだメンバーではありませんか？",
    login_welcome_title: "ログインしました",
    login_welcome_msg: "{name} さん、おかえりなさい。マイページは画面上部の「マイページ」ボタンからいつでも開けます。",
    logout_title: "ログアウトしました",
    logout_msg: "この端末からログアウトしました。",
    my_eyebrow: "マイページ",
    my_tab_notifications: "お知らせ",
    my_tab_books: "登録した本",
    my_tab_favorites: "お気に入り",
    my_tab_requests: "リクエスト",
    my_req_empty: "まだ本をリクエストしていません。リクエストや順番待ちをした本は、進み具合とともにここに表示されます。",
    my_req_browse: "本棚を見る",
    my_req_requested: "{owner} さんにリクエストしました",
    my_req_waitlisted: "順番待ちに登録しました",
    my_req_state_live: "{owner} さんからの受け渡しの連絡を待っています。",
    my_req_state_with_me: "受け取り済みです。読書をお楽しみください！",
    my_req_state_waiting: "順番待ち中です。貸出可能になったらお知らせします。",
    my_req_state_waiting_available: "貸出可能になりました。今すぐリクエストできます（先着順）。",
    my_req_state_ended: "このリクエストは終了しました。",
    my_req_state_gone: "この本は本棚から削除されました。",
    my_req_cant_cancel: "受け渡し済みのため、このリクエストは取り消せません。",
    my_req_cancel_btn: "リクエストを取り消す",
    my_req_cancel_confirm: "「{title}」のリクエストを取り消しますか？本は「貸出可」に戻り、{owner} さんにお知らせします。",
    my_req_cancel_yes: "取り消す",
    my_req_cancel_done_title: "リクエストを取り消しました",
    my_req_cancel_done_msg: "「{title}」は本棚に戻り、{owner} さんにお知らせしました。",
    my_req_leave_btn: "順番待ちをやめる",
    my_req_leave_confirm: "「{title}」の順番待ちをやめますか？",
    my_req_leave_yes: "やめる",
    my_req_leave_done_title: "順番待ちをやめました",
    my_req_leave_done_msg: "「{title}」の順番待ちから外れました。",
    my_req_remove_btn: "一覧から削除",
    my_req_remove_confirm: "「{title}」をリクエスト一覧から削除しますか？",
    my_req_remove_yes: "削除する",
    my_req_remove_done_title: "削除しました",
    my_req_remove_done_msg: "「{title}」をリクエスト一覧から削除しました。",
    my_req_keep: "そのままにする",
    my_req_err_title: "取り消せませんでした",
    my_req_err_denied: "リクエストの状況が変わった可能性があります（持ち主が受け渡し済みにした等）。マイページを開き直してください。それでも失敗する場合は再度ログインしてください。",
    my_notif_request_cancelled: "{name} さんが「{title}」のリクエストを取り消しました。「貸出可」に戻りました。",
    ev_cancelled: "リクエスト取り消し（貸出可能に戻る）",
    my_fav_empty: "お気に入りはまだありません。本棚の本の ☆ をタップすると、ここに保存されます。",
    fav_add: "お気に入りに追加",
    fav_remove: "お気に入りから外す",
    fav_added_title: "お気に入りに追加しました",
    fav_added_msg: "マイページの「お気に入り」からいつでも見られます。",
    fav_removed_title: "お気に入りから外しました",
    fav_removed_msg: "お気に入りから削除されました。",
    fav_error_title: "お気に入りを保存できませんでした",
    conf_own_note: "これはあなたの本です。ステータスはマイページ（登録した本）で更新してください。",
    conf_own_btn: "マイページを開く",
    card_my_book: "自分の本",
    my_waitlist_count: "順番待ち：{n}人",
    my_notif_my_waitlist_available: "「{title}」が貸出可能になりました。順番待ちをしていた本です。今すぐリクエストできます（先着順）。",
    my_notif_my_waitlist_missed: "「{title}」は先に別のメンバーがリクエストしました。順番待ちはそのままです。",
    my_btn_request_now: "今すぐリクエスト",
    my_waitlist_emailed: "順番待ちのメンバー{n}人にメールしました。",
    step_contacted: "メール済み",
    ev_contacted: "持ち主がリクエストした人にメールしました",
    ev_confirmed: "持ち主がステータスを確認しました",
    my_notif_handover_check: "「{title}」を{name}さんに渡しましたか？",
    my_email_btn: "{name}さんにメール",
    my_email_ask: "{name}さんにメールを送りましたか？",
    my_email_yes: "はい、送りました",
    my_email_not_yet: "まだです",
    my_email_note: "サイトからはメールアプリの状況が分からないため、送信したら「はい」を押してください。本の進捗に記録されます。",
    my_contacted_done: "{name}さんにメール済み・{when}",
    my_contacted_title: "記録しました",
    my_contacted_msg: "「{title}」：リクエストした人へのメールを記録しました。渡したらここで知らせてください。",
    my_checkin_now: "現在のステータスは「{status}」です。合っていますか？",
    my_checkin_done: "確認済み：{status}",
    my_btn_still_available: "はい、貸出可のまま",
    my_btn_still_borrowed: "まだ貸出中",
    my_btn_still_with_reader: "はい、まだ読者の手元にあります",
    my_confirmed_title: "ステータスを確認しました",
    my_confirmed_msg: "「{title}」は「{status}」のままです。",
    mail_req_subject: "Book & Chai：「{title}」のリクエストについて",
    mail_req_body: "{name}さん\n\nBook & Chai で「{title}」をリクエストいただきありがとうございます。\n受け渡し方法：{handoff}{station}\n\nご都合の良い日時と場所を教えてください。\n\n{owner}",
    my_delete_btn: "この本を削除",
    my_delete_confirm: "「{title}」を本棚から削除しますか？元に戻せません。",
    my_delete_yes: "削除する",
    my_delete_cancel: "キャンセル",
    my_delete_when_available: "本が戻って「貸出可」になると削除できます。",
    my_delete_done_title: "削除しました",
    my_delete_done_msg: "「{title}」を本棚から削除しました。",
    my_delete_err_title: "削除できませんでした",
    my_delete_err_denied: "削除できるのは本を登録したメンバーだけで、「貸出可」のときのみです。もう一度お試しいただくか、再度ログインしてください。",
    card_manage_mine: "マイページで管理",
    my_loading: "読み込み中…",
    my_notif_empty: "お知らせはまだありません。あなたの本にリクエストが届くと、ここに表示されます。",
    my_notif_email_note: "あなたの本へのリクエストと、リクエストした本の最新情報です。リクエストはメールでも届きます。",
    my_notif_request: "{name} さんが「{title}」をリクエストしました",
    my_notif_waitlist: "{name} さんが「{title}」の順番待ちに登録しました",
    my_notif_checkin: "メンバーが「{title}」のステータス確認を依頼しました",
    my_notif_new: "新着",
    my_notif_my_request: "{owner} さんの「{title}」をリクエストしました",
    my_notif_my_waitlist: "「{title}」の順番待ちに登録しました",
    my_notif_my_handed_over: "「{title}」が受け渡し完了になりました",
    my_notif_my_available: "「{title}」が貸出可能に戻りました",
    my_books_empty: "まだ本を登録していません。",
    my_requested_by: "リクエスト：{name} さん",
    my_btn_handed_over: "受け渡し完了にする",
    my_btn_fell_through: "リクエスト取り消し（貸出可能に戻す）",
    my_btn_returned: "返却済みにする",
    my_btn_pass_on: "読み終えたので次の読者へ回す",
    my_hint_pass_borrowed: "読み終えた人がマイページで「貸出可能」に戻すと、その人が次の持ち主になります。",
    my_status_updated: "ステータスを更新しました",
    my_updated_msg: "「{title}」を「{status}」にしました。",
    my_err_title: "更新できませんでした",
    my_err_relogin: "ログインの有効期限が切れました。もう一度ログインしてください。",
    my_err_denied: "この変更はできませんでした。本の状態が変わった可能性があります。ページを再読み込みして、もう一度お試しください。",
    my_member_id: "メンバーID",
    progress_btn: "進み具合",
    progress_title: "本の進み具合",
    progress_history: "これまでの記録",
    progress_no_history: "まだ記録がありません。これからの動きが記録されます。",
    progress_relisted_lend: "返却済み（{when}）。次の読者のために再び登録されています。",
    progress_relisted_pass: "次の読者へ渡りました（{when}）。再び登録されています。",
    step_listed: "登録",
    step_requested: "リクエスト",
    step_handed_over: "受け渡し",
    step_returned: "返却",
    step_passed_along: "次の読者へ",
    ev_listed: "本棚に登録",
    ev_requested: "リクエスト",
    ev_waitlisted: "順番待ちの登録",
    ev_handed_over: "受け渡し完了",
    ev_returned: "持ち主へ返却",
    ev_passed_along: "次の読者へ",
    ev_available: "リクエスト取り消し・貸出可能に戻る",
    ev_checkin: "ステータス確認の依頼",
    nav_menu: "メニュー",
    nav_two_tier: "2つの棚の仕組み",
    nav_bookshelf: "本棚を見る",
    nav_book_care: "本の扱い方",
    nav_mail: "郵送・手渡し",
    nav_contact: "お問い合わせ",
    nav_contact_us: "お問い合わせ",
    nav_invite: "サークル参加 →",
    nav_how: "使い方",
    nav_faq: "よくある質問",
    hero_member_q: "すでにメンバーの方は",
    video_caption: "30秒でわかる Book & Chai",
    video_play: "Book & Chai の動画を再生",
    video_soon_badge: "動画は近日公開",
    video_soon_title: "Book & Chai へようこそ",
    video_soon_sub: "読書サークルを紹介する短いアニメーション動画（英語・日本語）を準備中です。",
    how_eyebrow: "使い方",
    how_title: "次の一冊まで、3ステップ",
    how_1_title: "サークルに参加",
    how_1_desc: "簡単なプロフィールを送ると、すぐにメンバーIDが発行されます。参加は無料です。",
    how_2_title: "本を登録",
    how_2_desc: "読み終えた本を登録します。譲るなら Pass Along、30日間貸すなら Lend を選びます。",
    how_3_title: "借りて受け取る",
    how_3_desc: "本をリクエストし、駅で手渡しするか日本郵便で受け取ります。送料は受け取る人の負担です。",
    covers_credit_label: "表紙画像：",
    card_by: "著者：",
    card_shared_by: "シェア：",
    faq_title: "よくある質問",
    faq_1_q: "参加は無料ですか？",
    faq_1_a: "はい、無料です。かかるのは本を郵送するときの送料だけで、本を受け取る人が負担します。",
    faq_2_q: "誰が参加できますか？",
    faq_2_a: "日本に住んでいて、英語で本を読むのが好きな方ならどなたでも。出身を問わず、オープンマインドな読者を歓迎します。",
    faq_3_q: "本を借りるには？",
    faq_3_a: "本棚で本を選んで「リクエスト」を押し、メンバーIDとメールアドレスを入力します。持ち主にリクエストが届くので、駅での手渡しか日本郵便での受け取りを相談してください。",
    faq_4_q: "Pass Along と Lend の違いは？",
    faq_4_a: "Pass Along の本は、そのまま手元に残すことも次の読者へ回すこともできます。Lend の本は30日間の貸出で、同じ状態で持ち主へ返します。",
    faq_5_q: "Lend の本をもっと長く借りたいときは？",
    faq_5_a: "30日が過ぎる前に持ち主へ連絡してください。順番待ちの人がいなければ、たいてい延長できます。",
    faq_6_q: "郵送はどうするの？",
    faq_6_a: "クリックポスト、スマートレター、レターパックライトなど、日本郵便の定額サービスを使います。それぞれの特徴と受け取る人の支払い方法は「郵送・手渡し」ガイドをご覧ください。",
    faq_intro: "参加・借り方・郵送について、よくある質問をまとめました。",
    faq_more_desc: "メッセージを送っていただければ、折り返しご連絡します。",
    faq_more: "ほかに質問がありますか？",
    faq_contact: "お問い合わせ →",
    cta_title: "次の英語の本は、意外と近くにあります。",
    cta_desc: "無料で参加して、1冊登録して、日本中の読者から借りてみましょう。",
    footer_explore_heading: "サイト案内",
    hero_title: "英語の本を、日本中でシェアしよう。",
    hero_subtitle: "日本では英語の本はなかなか手に入りません。Book & Chai は、好きな本を貸したり次の読者へ譲ったりする、小さくてあたたかい読書サークルです。受け渡しは駅での手渡しか日本郵便で。",
    hero_cta_browse: "本棚を見る",
    hero_cta_add: "本を登録する →",
    hero_btn_add: "+ 本を登録する",
    hero_cta_join: "サークルに参加",
    tier_eyebrow: "シェアの仕組み",
    tier_title: "2つの棚のスタイル",
    tier_intro: "出品時に2つのスタンプから選べるため、気軽に読めるペーパーバックは自由に循環し、大切な愛蔵版はきれいなまま持ち主へ戻ります。",
    tier_pass_badge: "Pass Along",
    tier_pass_heading: "手元に残すか、自由に再出品",
    tier_pass_desc: "読み終えたペーパーバックを次の読者へつなぐ永久譲渡です。返却期限はなく、本棚に残すことも、日本全国の次の読者へ回すこともできます。",
    tier_lend_badge: "Lend · 30 Days",
    tier_lend_heading: "受け取った時の状態で返却",
    tier_lend_desc: "ハードカバーや技術書、お気に入りの一冊のための30日間貸出です。しおり使用必須（折り目禁止）で、次の予約がなければ延長も可能です。",
    shelf_eyebrow: "シェア中の蔵書",
    shelf_title: "コミュニティ本棚",
    shelf_add_btn: "+ 本を登録する",
    filter_all: "すべて",
    filter_pass: "Pass Along",
    filter_lend: "Lend · 30日",
    filter_lend_short: "Lend",
    filter_mine: "登録した本",
    search_placeholder: "書名・著者・持ち主・都市で検索...",
    status_all: "すべての状態",
    status_available: "貸出可能",
    status_requested: "リクエスト中 · 調整中",
    status_borrowed: "貸出中",
    empty_title: "本棚にはまだ本がありません。「+ 本を登録する」から最初の1冊をシェアしましょう。",
    empty_reset: "フィルターをリセット",
    pledge_eyebrow: "本のケアとエチケット",
    pledge_title: "本を愛する人の約束",
    pledge_1_title: "1. しおりを使う",
    pledge_1_desc: "ページの角を折ったり（ドッグイヤー）、背表紙を強く開いたりしないでください。",
    pledge_2_title: "2. 水濡れ・チャイ厳禁",
    pledge_2_desc: "持ち運びや郵送時は防水スリーブに入れ、飲み物から離して大切に扱います。",
    pledge_3_title: "3. 30日以内の返却連絡",
    pledge_3_desc: "Lend（貸出）の本は30日以内に返却するか、事前に持ち主へ延長を相談します。",
    pledge_4_title: "4. 手渡し時の確認",
    pledge_4_desc: "受け渡し時に表紙の状態を確認し、次に読む人へ気持ちよくつなぎます。",
    mail_summary_eyebrow: "送料は受取人（借り手）負担",
    mail_summary_title: "日本全国の郵送・手渡しガイド",
    mail_summary_desc: "同じ街なら駅で無料手渡し、遠方の場合はクリックポスト・スマートレター・レターパックライトで全国発送できます。",
    mail_summary_btn: "料金と支払い方法を見る ↗",
    footer_tagline: "すべての本好きに開かれた、日本全国の英語読書サークル。駅での手渡しや全国一律の郵便で本をつなぎます。",
    footer_contact_heading: "お問い合わせ",
    footer_contact_link: "お問い合わせフォーム",
    footer_copy: "Book & Chai — 日本全国の読書サークル",
    footer_note: "紹介制コミュニティ · 一冊ずつ大切に。",
    status_available_label: "貸出可能",
    status_requested_label: "リクエスト中 · 受け渡し調整中",
    status_borrowed_label: "貸出中",
    action_request: "リクエスト →",
    action_waitlist: "順番待ち →",
    action_confirm: "ステータスを報告",
    req_eyebrow_request: "本をリクエスト",
    req_eyebrow_waitlist: "順番待ちに登録",
    req_label_id: "メンバー招待ID *",
    req_label_name: "お名前 *",
    req_ph_name: "お名前を入力",
    req_label_contact: "登録済みのメールアドレス *",
    req_ph_contact: "you@example.com",
    req_label_handoff: "受け取り方法 *",
    req_opt_station: "最寄り駅での手渡し（無料）",
    req_opt_clickpost: "日本郵便：クリックポスト（¥185 · 受取人払い）",
    req_opt_smartletter: "日本郵便：スマートレター（¥210 · 受取人払い）",
    req_opt_letterpack: "日本郵便：レターパックライト（¥430 · 受取人払い）",
    req_postal_note: "日本郵便の定額サービスは発払いのため、受取人（借り手）がPayPay等で送料を精算するか、クリックポストのPDFラベルを送信します。",
    req_label_station: "希望の都市・最寄り駅 *",
    req_ph_station: "例：横浜駅、渋谷駅、梅田駅",
    req_pledge_check: "本を愛する人の約束（しおり使用・水濡れ厳禁・返却ルール）に同意します。",
    req_btn_request: "リクエストを送信",
    req_btn_waitlist: "順番待ちに登録",
    req_sent_badge: "リクエスト受付完了 · 受信トレイを確認",
    req_sent_hint: "ご登録のメールアドレス宛にリクエスト内容をお送りしました。受信トレイ（念のため迷惑メールフォルダも）をご確認ください。本の受け渡しについては、持ち主からメールが届きます。",
    req_btn_done: "閉じる",
    add_eyebrow: "本棚に追加",
    add_title: "本をシェアする",
    add_label_id: "メンバー招待ID *",
    add_get_id_link: "IDをお持ちでない方はこちら →",
    inline_join_link: "サークル参加 →",
    add_ph_id: "BC-XXXX-000",
    add_label_title: "本のタイトル *",
    add_ph_title: "本のタイトルを入力",
    add_label_author: "著者名 *",
    add_ph_author: "著者名を入力",
    add_label_tier: "シェア方法 *",
    add_opt_pass: "Pass Along（譲り渡し）",
    add_opt_lend: "Lend（30日間貸出）",
    add_label_city: "お住まいの都市・駅 *",
    add_ph_city: "例：横浜 / 関東",
    add_label_owner: "お名前 *",
    add_ph_owner: "表示名を入力",
    add_label_email: "登録済みのメールアドレス *",
    add_ph_email: "you@example.com",
    add_label_note: "本の状態・メモ",
    add_ph_note: "例：ハードカバー・状態良好。全国郵送対応可能です。",
    add_btn_submit: "本棚に公開する",
    err_member_not_found: "メンバーが見つかりません。先にこちらから参加してください：",
    inv_err_exists: "このメールアドレスでは新しいメンバーIDを発行できませんでした。以前に参加済みの場合は、最初のウェルカムメールに記載のメンバーIDをご利用ください。お困りの場合は：",
    inv_err_unavailable: "現在、登録を完了できませんでした。しばらくしてから再度お試しください。",
    inv_err_save_failed: "現在、登録を完了できませんでした。お手数ですが、こちらからお知らせください：",
    inv_warn_record_failed: "メンバーIDは有効ですが、登録内容が運営者に届きませんでした。上記のIDをこちらからお知らせください：",
    err_save_failed: "現在保存できませんでした。変更は行われていません。しばらくしてから再度お試しください。",
    req_warn_log_failed: "運営者用のリクエスト記録を保存できませんでした。こちらからお知らせください：",
    err_offline: "オフラインのようです。インターネット接続を確認してから、もう一度お試しください。",
    act_just_now: "たった今",
    share_published: "「{title}」を本棚に追加しました。",
    share_invite: "サークルを広げましょう。英語の本が好きな友だちにシェアしてください。リンクからこの本を直接見られます。",
    share_text: "日本全国の英語本シェアサークル「Book & Chai」に「{title}」を登録しました。ぜひ見てみてください：",
    share_copy: "リンクをコピー",
    share_native: "シェア…",
    share_add_another: "別の本を追加",
    share_done: "閉じる",
    shelf_show_more: "さらに{n}冊を表示 · 全{total}冊",
    shelf_range: "全{total}冊中 {from}〜{to}冊目",
    shelf_pages_label: "本棚のページ",
    shelf_page_label: "{n}ページ目",
    shelf_prev: "前のページ",
    shelf_next: "次のページ",
    share_card_btn: "シェア用リンクをコピー",
    share_card_copied_title: "リンクをコピーしました",
    share_card_copied_msg: "本のリンクをクリップボードにコピーしました。好きな場所に貼り付けてシェアしてください。",
    share_copied_title: "リンクをコピーしました",
    share_banner: "友だちが「{title}」（{owner} さん）をシェアしてくれました。Book & Chai は、日本全国で英語の本をシェアする小さな読書サークルです。メンバーはこのような本を借りられます。",
    share_banner_join: "サークルに参加 →",
    act_listed: "追加",
    act_requested: "リクエスト",
    act_waitlisted: "順番待ち登録",
    act_borrowed: "受け渡し",
    act_available: "貸出可能に戻る",
    err_connection: "メンバーIDを確認するためにサーバーへ接続できませんでした。接続を確認してから、もう一度お試しください。",
    err_timeout: "接続が遅いか、途中で切れました。ページを再読み込みしてから、もう一度お試しください。",
    contact_link: "お問い合わせ →",
    contact_prefill_join_exists: "{email} で参加しようとしましたが、新しいメンバーIDを発行できないと表示されました。",
    contact_prefill_join_failed: "{email} で参加しようとしましたが、登録を完了できませんでした。",
    contact_prefill_record_failed: "メンバーID {id} は有効ですが、登録内容が運営者に届きませんでした。",
    contact_prefill_request_log: "メンバーID {id} で「{title}」をリクエストしました。リクエストは送信されましたが、運営者用の記録を保存できませんでした。",
    err_member_email_mismatch: "入力されたメールアドレスがメンバー招待IDの登録情報と一致しません。",
    inv_eyebrow: "招待制サークル参加",
    inv_title: "サークルに参加する",
    inv_subtitle: "登録後すぐにメンバー招待IDが発行され、日本全国で本の登録・リクエストが可能になります。",
    inv_issued_label: "あなたのメンバー招待ID",
    inv_btn_copy: "IDをコピー",
    inv_issued_note: "ご登録のメールアドレス宛にメンバー招待IDをお送りしました。受信トレイ（念のため迷惑メールフォルダも）をご確認ください。",
    inv_btn_add_now: "今すぐ本を登録する →",
    inv_label_name: "お名前 *",
    inv_ph_name: "お名前を入力",
    inv_label_email: "メールアドレス *",
    inv_ph_email: "you@example.com",
    inv_label_phone: "電話番号 *",
    inv_ph_phone: "090-0000-0000",
    inv_label_city: "お住まいの都市・都道府県 *",
    inv_ph_city: "例：神奈川県横浜市、東京都、大阪府...",
    inv_label_vouch: "紹介者 または 自己紹介 *",
    inv_ph_vouch: "紹介してくれたメンバー名、または好きな本のジャンルなど",
    inv_label_book: "シェアしたい英語本（1〜2冊・任意）",
    inv_ph_book: "シェアしたい英語本のタイトルを入力",
    inv_btn_submit: "メンバーIDを発行して参加",
    conf_eyebrow: "ステータスを報告",
    conf_meta: "シェア：{owner} · 本棚の表示：{status}",
    conf_intro: "この本のステータスが違っているようですか？持ち主と主催者に知らせると、確認してもらえます。",
    conf_note_label: "どこが違っていますか？（任意）",
    conf_note_ph: "例：「貸出可能」になっていますが、先週貸し出されたと思います。",
    conf_footer: "自分の本のステータスはマイページで変更できます。",
    conf_btn_submit: "報告を送る",
    conf_err_lend_owner_only: "Lend（貸出）の本は、登録した持ち主本人のメンバー招待IDとメールアドレスでのみステータスを更新できます。",
    conf_err_same_status: "この本はすでに「{status}」のため、変更はありません。",
    req_err_just_taken: "たった今、別のメンバーがこの本をリクエストしました。この画面を閉じて、本の「順番待ち」から登録してください。",
    conf_checkin_logged: "ありがとうございます。持ち主と主催者がこの本のステータスを確認します。",
    conf_checkin_title: "報告を送りました",
    req_toast_request_title: "リクエストを送信しました",
    req_toast_request_msg: "「{title}」のリクエストを持ち主に送りました。受け渡しについて持ち主からメールが届きます。",
    req_toast_waitlist_title: "順番待ちに登録しました",
    req_toast_waitlist_msg: "「{title}」の順番待ちに登録しました。貸出可になったらメールでお知らせします。",
    req_email_failed: "注：自動メールを送信できませんでした（{reason}）。リクエストは保存されています。",
    inv_email_failed: "注：自動メールを送信できませんでした（{reason}）。上のIDを控えてください。",
    mail_eyebrow: "送料は受取人払い",
    mail_title: "日本全国の郵送・手渡しガイド",
    mail_intro: "同じ街なら駅で無料の手渡し。それ以外は日本郵便の定額サービスで送り、送料は受け取る人が負担します。",
    mail_cp_name: "クリックポスト",
    mail_sl_name: "スマートレター",
    mail_lp_name: "レターパックライト",
    mail_cp_desc: "厚さ3cmまで · 追跡あり",
    mail_sl_desc: "A5・厚さ2cmまで · プリンター不要",
    mail_lp_desc: "A4・厚さ3cmまで · 追跡あり",
    mail_how_title: "送料の支払い方",
    mail_paypay_desc: "送り主が発送し、受け取る人が PayPay か銀行振込で送料を返します。",
    mail_pdf_desc: "または、受け取る人がクリックポストのラベルを購入し、PDFを送り主に送ります。",
    contact_eyebrow: "お問い合わせ",
    contact_title: "Book & Chai へのお問い合わせ",
    contact_subtitle: "本のシェア方法や郵送、サークル参加についてのご質問はこちらからお気軽にどうぞ。",
    contact_name_label: "お名前 *",
    contact_name_ph: "お名前を入力",
    contact_email_label: "メールアドレス *",
    contact_email_ph: "you@example.com",
    contact_topic_label: "お問い合わせ項目",
    contact_topic_general: "一般的なご質問",
    contact_topic_handoff: "本の受け渡し・郵送について",
    contact_topic_collab: "読書会・コラボレーションについて",
    contact_topic_other: "その他",
    contact_msg_label: "メッセージ *",
    contact_msg_ph: "お問い合わせ内容をご記入ください",
    contact_btn_submit: "メッセージを送信"
  }
};

function t(key) {
  return (I18N[currentLang] && I18N[currentLang][key]) || I18N.en[key] || key;
}

function setLanguage(lang) {
  currentLang = lang === "ja" ? "ja" : "en";
  localStorage.setItem(STORAGE_LANG_KEY, currentLang);
  document.documentElement.lang = currentLang;

  const btnEn = document.getElementById("lang-btn-en");
  const btnJa = document.getElementById("lang-btn-ja");
  if (btnEn && btnJa) {
    btnEn.classList.toggle("is-active", currentLang === "en");
    btnJa.classList.toggle("is-active", currentLang === "ja");
    btnEn.setAttribute("aria-pressed", String(currentLang === "en"));
    btnJa.setAttribute("aria-pressed", String(currentLang === "ja"));
  }

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key && I18N[currentLang][key]) {
      el.textContent = I18N[currentLang][key];
    }
  });

  document.querySelectorAll("[data-i18n-html]").forEach((el) => {
    const key = el.getAttribute("data-i18n-html");
    if (key && I18N[currentLang][key]) {
      el.innerHTML = I18N[currentLang][key];
    }
  });

  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    if (key && I18N[currentLang][key]) {
      el.setAttribute("placeholder", I18N[currentLang][key]);
    }
  });

  renderVideo();
  renderBooks();
  renderMemberNav();
  renderMyPage();
  renderProgressModal();
}

function openModal(id) {
  // Adding a book needs a logged-in member: log in first, then the form opens.
  if (id === "add-book-modal" && !currentMember) {
    requireLogin("login_reason_add", () => openModal("add-book-modal"));
    return;
  }
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  if (id === "add-book-modal") {
    hideInlineError("add-id-error");
    hideSharePanel();
  }
  if (id === "login-modal") {
    hideInlineError("login-error");
    renderLoginReason();
  }
  prefillMemberFields(id);
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  // Closing the login screen without logging in drops what it was opened for.
  if (id === "login-modal" && !modal.classList.contains("hidden")) afterLogin = null;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
}

function switchToInviteModal() {
  closeModal("add-book-modal");
  openModal("invite-modal");
}

function switchFromRequestToInviteModal() {
  closeModal("request-modal");
  openModal("invite-modal");
}

function setTierFilter(tier) {
  activeTierFilter = tier;
  shelfPage = 1;
  document.querySelectorAll(".tier-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tier === tier);
  });
  renderBooks();
}

function resetFilters() {
  setTierFilter("all");
  const searchEl = document.getElementById("search-input");
  const statusEl = document.getElementById("status-filter");
  if (searchEl) searchEl.value = "";
  if (statusEl) statusEl.value = "all";
  renderBooks();
}

// ---------- Book covers from Open Library ----------
// Looked up once per title/author and remembered in this browser, so the
// shelf doesn't ask Open Library again on every visit. Misses are retried
// after a week. If no cover is found, the coloured block stays.
// v2: smarter matching, so misses saved by the first version are looked up again.
const COVER_CACHE_KEY = "bc_covers_v2";
const COVER_RETRY_MS = 3 * 24 * 60 * 60 * 1000;
let coverCache = {};
try {
  coverCache = JSON.parse(localStorage.getItem(COVER_CACHE_KEY) || "{}") || {};
} catch {
  coverCache = {};
}
const coverPending = new Set();
let coverQueue = Promise.resolve();

function coverKeyFor(book) {
  return `${(book.title || "").trim().toLowerCase()}|${(book.author || "").trim().toLowerCase()}`;
}

// Lowercase, no accents or punctuation: "Héctor García" -> "hector garcia".
function normText(str) {
  return (str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// "Ikigai: The Japanese secret…" -> "Ikigai" (hyphens inside words are kept).
function mainTitle(title) {
  return (title || "").split(/:| \(| - | – | — /)[0].trim();
}

// First author only, without titles: "Dr. Steven R Gundry, MD" -> "steven r gundry".
function cleanAuthor(author) {
  const first = (author || "").split(/,|&|\/| and /i)[0];
  return normText(first)
    .split(" ")
    .filter((w) => !["dr", "prof", "md", "phd", "mr", "mrs", "ms"].includes(w))
    .join(" ");
}

async function searchCovers(title, author) {
  const params = new URLSearchParams({ title, limit: "10", fields: "cover_i,title,author_name" });
  if (author) params.set("author", author);
  const res = await fetch(`https://openlibrary.org/search.json?${params}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Open Library ${res.status}`);
  return (await res.json())?.docs || [];
}

// Only accept a result whose title and author match the book, so another
// book's cover can't be used by mistake.
function pickCover(docs, wantTitle, wantAuthor) {
  const lastName = wantAuthor.split(" ").pop() || "";
  for (const d of docs) {
    if (!Number.isInteger(d.cover_i) || d.cover_i <= 0) continue;
    const title = normText(d.title);
    if (!(title === wantTitle || title.startsWith(wantTitle + " "))) continue;
    const authors = (d.author_name || []).map(normText);
    if (lastName && !authors.some((a) => a.split(" ").includes(lastName))) continue;
    return d.cover_i;
  }
  return null;
}

async function findCoverId(book) {
  const full = (book.title || "").trim();
  const short = mainTitle(full);
  const author = cleanAuthor(book.author);
  const wantTitle = normText(short);
  const tries = [
    [full, author],
    [short, author],
    [short, ""]
  ];
  const seen = new Set();
  for (const [title, auth] of tries) {
    const key = `${title}|${auth}`;
    if (!title || seen.has(key)) continue;
    seen.add(key);
    const id = pickCover(await searchCovers(title, auth), wantTitle, author);
    if (id) return id;
  }
  return null;
}

function loadCovers(list) {
  for (const book of list) {
    const key = coverKeyFor(book);
    const cached = coverCache[key];
    if (!book.title || coverPending.has(key)) continue;
    if (cached && (cached.u || Date.now() - cached.t < COVER_RETRY_MS)) continue;
    coverPending.add(key);
    // One request at a time, to be polite to Open Library.
    coverQueue = coverQueue.then(async () => {
      try {
        const id = await findCoverId(book);
        coverCache[key] = { u: id ? `https://covers.openlibrary.org/b/id/${id}-M.jpg` : "", t: Date.now() };
        localStorage.setItem(COVER_CACHE_KEY, JSON.stringify(coverCache));
        if (id) applyCover(key);
      } catch (err) {
        // Open Library is slow or unreachable: try this book again in an hour.
        coverCache[key] = { u: "", t: Date.now() - COVER_RETRY_MS + 60 * 60 * 1000 };
        console.warn("Cover lookup failed:", err?.message || err);
      } finally {
        coverPending.delete(key);
      }
    });
  }
}

function applyCover(key) {
  const url = coverCache[key]?.u;
  if (!url) return;
  document.querySelectorAll("[data-cover-key]").forEach((el) => {
    if (el.dataset.coverKey !== key || el.querySelector("img")) return;
    const img = document.createElement("img");
    img.alt = "";
    img.decoding = "async";
    img.src = url;
    el.appendChild(img);
    wireCoverImages(el);
  });
}

function wireCoverImages(root) {
  root.querySelectorAll(".book-cover img").forEach((img) => {
    if (img.complete && img.naturalWidth > 1) {
      img.classList.add("is-loaded");
      return;
    }
    img.addEventListener("load", () => {
      // Open Library serves a 1x1 image when it has no cover.
      if (img.naturalWidth > 1) img.classList.add("is-loaded");
      else img.remove();
    }, { once: true });
    img.addEventListener("error", () => img.remove(), { once: true });
  });
}

// ---------- Video (YouTube, Book & Chai channel) ----------
// Paste the 11-character video IDs here once the videos are on YouTube.
// For https://www.youtube.com/watch?v=AbCdEfGhIjK the ID is AbCdEfGhIjK.
const VIDEO_IDS = { en: "", ja: "" };
// The channel link for the footer, e.g. "https://www.youtube.com/@bookandchai".
const YOUTUBE_CHANNEL_URL = "";

// Videos hosted with the site (in public/video/), used until a YouTube ID is set
// for that language. Each language only shows its own video: no fallback.
const LOCAL_VIDEOS = {
  en: { src: "video/book-and-chai-intro-en.mp4", poster: "video/book-and-chai-intro-en-poster.jpg", captions: "video/book-and-chai-intro-en.vtt", lang: "en", label: "English" },
  ja: { src: "video/book-and-chai-intro-ja.mp4", poster: "video/book-and-chai-intro-ja-poster.jpg", captions: "video/book-and-chai-intro-ja.vtt", lang: "ja", label: "日本語" }
};

function renderLocalVideo(slot, video) {
  const base = import.meta.env.BASE_URL;
  const key = `local:${video.src}`;
  // Keep a playing video when nothing changed.
  if (slot.dataset.videoId === key) return;
  slot.dataset.videoId = key;
  slot.innerHTML = `
    <video class="video-local" controls playsinline preload="none" poster="${base}${video.poster}">
      <source src="${base}${video.src}" type="video/mp4" />
      <track kind="captions" src="${base}${video.captions}" srclang="${video.lang}" label="${video.label}" />
    </video>`;
}

function renderVideo() {
  const slot = document.getElementById("video-slot");
  const caption = document.getElementById("video-caption");
  if (!slot) return;
  const raw = VIDEO_IDS[currentLang] || VIDEO_IDS.en || "";
  const id = /^[\w-]{11}$/.test(raw) ? raw : "";
  const local = !id ? LOCAL_VIDEOS[currentLang] : null;
  if (caption) caption.classList.toggle("hidden", !id && !local);

  if (local) {
    renderLocalVideo(slot, local);
    return;
  }

  if (!id) {
    slot.dataset.videoId = "";
    slot.innerHTML = `
      <div class="video-placeholder">
        <span class="vp-badge">${escapeHtml(t("video_soon_badge"))}</span>
        <div class="vp-books" aria-hidden="true"><i style="height:4.2rem"></i><i style="height:5.4rem"></i><i style="height:3.6rem"></i><i style="height:4.8rem"></i></div>
        <p class="vp-title">${escapeHtml(t("video_soon_title"))}</p>
        <p class="vp-sub">${escapeHtml(t("video_soon_sub"))}</p>
      </div>`;
    return;
  }
  // Keep a playing video when nothing changed.
  if (slot.dataset.videoId === id) return;
  slot.dataset.videoId = id;
  slot.innerHTML = `
    <button type="button" class="video-play cursor-pointer" aria-label="${escapeHtml(t("video_play"))}">
      <img class="video-poster" src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt="" />
      <span><svg viewBox="0 0 24 24" fill="currentColor" class="w-7 h-7 ml-1" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg></span>
    </button>`;
  slot.querySelector(".video-play").addEventListener("click", () => {
    const lang = currentLang === "ja" ? "ja" : "en";
    slot.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&hl=${lang}&cc_lang_pref=${lang}" title="Book &amp; Chai" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
  });
}

function showYouTubeLink() {
  const item = document.getElementById("footer-youtube");
  const link = document.getElementById("footer-youtube-link");
  if (!item || !link || !/^https:\/\/(www\.)?youtube\.com\//.test(YOUTUBE_CHANNEL_URL)) return;
  link.href = YOUTUBE_CHANNEL_URL;
  item.classList.remove("hidden");
}

// ---------- Shelf paging ----------
// 6 books a page, with numbered pages under the shelf (‹ 1 2 3 … 17 ›).
const SHELF_PAGE = 6;
let shelfPage = 1;

// Search, status and tier changes start again from the first page.
function onShelfFilterChange() {
  shelfPage = 1;
  renderBooks();
}

function goToShelfPage(n) {
  shelfPage = n;
  renderBooks();
  document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

// The page numbers to show: always the first and last, the current page and
// its neighbours, and "…" for the gaps (1 … 4 5 6 … 17).
function shelfPageList(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const keep = new Set([1, total, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((n) => keep.add(n));
  if (current >= total - 2) [total - 3, total - 2, total - 1].forEach((n) => keep.add(n));
  const nums = [...keep].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
  const out = [];
  nums.forEach((n, i) => {
    if (i && n - nums[i - 1] > 1) out.push("…");
    out.push(n);
  });
  return out;
}

// Page numbers for a list (the shelf, or a My page tab): which list the
// buttons belong to goes in data-page-list, the page in data-page.
function pagerHtml(list, current, total, count, perPage) {
  const arrow = (n, label, glyph) =>
    `<button type="button" class="shelf-page shelf-page-arrow" data-page-list="${list}" data-page="${n}" aria-label="${escapeHtml(label)}"${n < 1 || n > total ? " disabled" : ""}>${glyph}</button>`;
  const nums = shelfPageList(current, total)
    .map((n) =>
      n === "…"
        ? `<span class="shelf-page-gap" aria-hidden="true">…</span>`
        : `<button type="button" class="shelf-page${n === current ? " is-current" : ""}" data-page-list="${list}" data-page="${n}"${n === current ? ' aria-current="page"' : ""} aria-label="${escapeHtml(fillTemplate(t("shelf_page_label"), { n: String(n) }))}">${n}</button>`
    )
    .join("");
  const from = (current - 1) * perPage + 1;
  const to = Math.min(current * perPage, count);
  return `<nav class="shelf-pager" aria-label="${escapeHtml(t("shelf_pages_label"))}">${arrow(current - 1, t("shelf_prev"), "‹")}${nums}${arrow(current + 1, t("shelf_next"), "›")}</nav>
    <p class="shelf-range">${escapeHtml(fillTemplate(t("shelf_range"), { from: String(from), to: String(to), total: String(count) }))}</p>`;
}

function shelfPagerHtml(total, count) {
  return pagerHtml("shelf", shelfPage, total, count, SHELF_PAGE);
}

// ---------- Share a book from its card ----------
// Copies the book's link and confirms with a message; no system share sheet.
function shareBookFromCard(bookId) {
  const book = books.find((b) => String(b.id) === String(bookId));
  if (!book) return;
  copyBookLink(bookShareUrl(book.id));
}

async function copyBookLink(url) {
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    const tmp = document.createElement("textarea");
    tmp.value = url;
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand("copy");
    tmp.remove();
  }
  showToast(t("share_card_copied_title"), t("share_card_copied_msg"));
}

// ---------- Favourites ----------
// Logged-in members star books on the shelf; My page lists them under
// Favourites. Stored per member and book in favorites/{memberId}_{bookId}.
function isFavorite(bookId) {
  return Boolean(currentMember && memberData.favorites.has(String(bookId)));
}

function favoriteRef(bookId) {
  return doc(db, "artifacts", appId, "public", "data", "favorites", `${currentMember.id}_${bookId}`);
}

async function toggleFavorite(bookId) {
  if (!currentMember || !db) return;
  const id = String(bookId);
  const was = memberData.favorites.has(id);
  // Show the change at once; the live list confirms it (or puts it back).
  if (was) memberData.favorites.delete(id);
  else memberData.favorites.set(id, Date.now());
  renderBooks();
  renderMyPage();
  try {
    if (was) await withTimeout(deleteDoc(favoriteRef(id)));
    else await withTimeout(setDoc(favoriteRef(id), { memberId: currentMember.id, bookId: id, createdAt: serverTimestamp() }));
    showToast(t(was ? "fav_removed_title" : "fav_added_title"), t(was ? "fav_removed_msg" : "fav_added_msg"));
  } catch (err) {
    console.error("Favourite save error:", err?.code, err?.message, err);
    if (was) memberData.favorites.set(id, Date.now());
    else memberData.favorites.delete(id);
    renderBooks();
    renderMyPage();
    if (err?.code === "permission-denied" && (await loginExpired())) return;
    showToast(t("fav_error_title"), saveErrorText(err));
  }
}

function favButton(book) {
  const on = isFavorite(book.id);
  const label = t(on ? "fav_remove" : "fav_add");
  return `<button type="button" data-book-action="fav" data-book-id="${escapeHtml(book.id)}" class="book-fav${on ? " is-on" : ""} cursor-pointer" aria-pressed="${on}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}: ${escapeHtml(book.title)}">
      <svg viewBox="0 0 24 24" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.8l2.85 5.78 6.38.93-4.62 4.5 1.09 6.35L12 17.36l-5.7 3 1.09-6.35-4.62-4.5 6.38-.93z"/></svg>
    </button>`;
}

function isMyBook(book) {
  return Boolean(currentMember && book && memberData.bookIds.has(String(book.id)));
}

function myBookBadge() {
  return `<span class="my-book-badge"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>${escapeHtml(t("card_my_book"))}</span>`;
}

function renderBooks() {
  const listEl = document.getElementById("books-list");
  const emptyEl = document.getElementById("empty-state");
  if (!listEl || !emptyEl) return;

  const searchQuery = (document.getElementById("search-input")?.value || "").trim().toLowerCase();
  const statusFilter = document.getElementById("status-filter")?.value || "all";

  const filtered = books.filter((book) => {
    const matchesTier =
      activeTierFilter === "all" ||
      (activeTierFilter === "mine" ? isMyBook(book) : book.tier === activeTierFilter);
    const matchesStatus = statusFilter === "all" || book.status === statusFilter;
    const matchesSearch =
      !searchQuery ||
      (book.title || "").toLowerCase().includes(searchQuery) ||
      (book.author || "").toLowerCase().includes(searchQuery) ||
      (book.owner || "").toLowerCase().includes(searchQuery) ||
      (book.city || "").toLowerCase().includes(searchQuery);
    return matchesTier && matchesStatus && matchesSearch;
  });

  const emptyTitle = emptyEl.querySelector("[data-i18n='empty_title']");
  if (emptyTitle) emptyTitle.textContent = t(activeTierFilter === "mine" && !searchQuery && statusFilter === "all" ? "my_books_empty" : "empty_title");
  if (filtered.length === 0) {
    listEl.innerHTML = "";
    emptyEl.classList.remove("hidden");
    return;
  }

  emptyEl.classList.add("hidden");

  const totalPages = Math.ceil(filtered.length / SHELF_PAGE);
  // A book opened from a shared link must be on the page shown.
  if (sharedBookId && !sharedBookShown) {
    const idx = filtered.findIndex((b) => String(b.id) === sharedBookId);
    if (idx >= 0) shelfPage = Math.floor(idx / SHELF_PAGE) + 1;
  }
  // Books removed meanwhile: stay within the pages there are.
  shelfPage = Math.min(Math.max(1, shelfPage), totalPages);
  const visible = filtered.slice((shelfPage - 1) * SHELF_PAGE, shelfPage * SHELF_PAGE);
  const pagerEl = document.getElementById("shelf-more");
  if (pagerEl) {
    pagerEl.classList.toggle("hidden", totalPages <= 1);
    pagerEl.innerHTML = totalPages > 1 ? shelfPagerHtml(totalPages, filtered.length) : "";
  }

  listEl.innerHTML = visible
    .map((book) => {
      const isPassAlong = book.tier === "pass-along";
      const isAvailable = book.status === "Available";
      const isRequested = book.status === "Requested";

      const stampHtml = isPassAlong
        ? `<span class="stamp-pass">${escapeHtml(t("filter_pass"))}</span>`
        : `<span class="stamp-lend">${escapeHtml(t("filter_lend"))}</span>`;

      const dotColor = isAvailable ? "var(--bc-teal)" : isRequested ? "var(--bc-rust)" : "#9aa0ae";
      const statusText = isAvailable
        ? t("status_available_label")
        : isRequested
        ? t("status_requested_label")
        : t("status_borrowed_label");

      const safeId = escapeHtml(book.id);
      // Logged out: the member actions look disabled; tapping one asks to log in.
      const locked = !currentMember;
      const lockAttrs = locked ? ` aria-disabled="true" data-tip="${escapeHtml(t("login_to_use"))}"` : "";
      const lockIcon = locked
        ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lock-icon" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`
        : "";
      const lockCls = locked ? " is-locked" : "";
      // A logged-in member's own books (or Pass Along books they hold): a
      // "My book" badge, and My page instead of Request / Waitlist.
      const isMine = isMyBook(book);
      const primaryAction = isMine
        ? `<button data-book-action="mine" data-book-id="${safeId}" class="book-btn-secondary cursor-pointer">${escapeHtml(t("card_manage_mine"))}</button>`
        : isAvailable
        ? `<button data-book-action="request" data-book-id="${safeId}" class="book-btn-primary${lockCls} cursor-pointer"${lockAttrs}>${lockIcon}${escapeHtml(t("action_request"))}</button>`
        : `<button data-book-action="request" data-book-id="${safeId}" class="book-btn-secondary${lockCls} cursor-pointer"${lockAttrs}>${lockIcon}${escapeHtml(t("action_waitlist"))}</button>`;

      const coverClass = isPassAlong ? COVER_PASS : COVER_LEND;
      const coverKey = coverKeyFor(book);
      const coverUrl = coverCache[coverKey]?.u || "";
      const coverImg = coverUrl ? `<img src="${escapeHtml(coverUrl)}" alt="" loading="lazy" decoding="async" />` : "";
      const isShared = String(book.id) === sharedBookId && Date.now() < sharedHighlightUntil;

      return `
        <article data-book-card="${safeId}" class="book-card${isShared ? " is-shared" : ""}${isMine ? " is-mine" : ""}">
          <div class="flex items-start gap-4">
            <div class="book-cover ${coverClass} select-none" data-cover-key="${escapeHtml(coverKey)}" aria-hidden="true">
              <span class="text-[7px] uppercase tracking-wider opacity-75 line-clamp-1">${escapeHtml(t(isPassAlong ? "filter_pass" : "filter_lend"))}</span>
              <span class="text-[10px] font-semibold leading-tight line-clamp-4">${escapeHtml(book.title)}</span>
              ${coverImg}
            </div>
            <div class="min-w-0 flex-1">
              ${stampHtml}${isMine ? myBookBadge() : ""}
              <h3 class="book-title mt-2">${escapeHtml(book.title)}</h3>
              <p class="text-xs text-sepia mt-1">${escapeHtml(t("card_by"))} ${escapeHtml(book.author)}</p>
              <p class="text-xs mt-2.5 text-ink"><span class="status-dot" style="background:${dotColor}"></span>${escapeHtml(statusText)}</p>
              <p class="text-xs text-sepia mt-1">${escapeHtml(book.city)} · ${escapeHtml(t("card_shared_by"))} <span class="text-ink">${escapeHtml(book.owner)}</span></p>
            </div>
            ${currentMember && !isMine ? favButton(book) : ""}
          </div>
          ${book.note ? `<p class="book-note">“${escapeHtml(book.note)}”</p>` : ""}
          <p class="text-[11px] text-sepia mt-2.5 mb-4">${activityHtml(book)}</p>
          <div class="book-actions">
            ${primaryAction}
            <button data-book-action="share" data-book-id="${safeId}" class="book-btn-share cursor-pointer" title="${escapeHtml(t("share_card_btn"))}" aria-label="${escapeHtml(t("share_card_btn"))}: ${escapeHtml(book.title)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="m16 6-4-4-4 4"/><path d="M12 2v13"/></svg>
            </button>
            ${isMine ? "" : `<button data-book-action="confirm" data-book-id="${safeId}" class="book-btn-link${lockCls} cursor-pointer"${lockAttrs}>${escapeHtml(t("action_confirm"))}</button>`}
          </div>
        </article>
      `;
    })
    .join("");
  wireCoverImages(listEl);
  loadCovers(visible);
  highlightSharedBook();
}

function openRequestModal(bookId) {
  const book = books.find((b) => String(b.id) === String(bookId));
  if (!book) return;
  if (!currentMember) {
    requireLogin(book.status === "Available" ? "login_reason_request" : "login_reason_waitlist", () => openRequestModal(bookId));
    return;
  }
  if (isMyBook(book)) {
    openMyPage("books");
    return;
  }

  const reqForm = document.getElementById("req-form");
  const reqSentBox = document.getElementById("req-sent-box");
  if (reqForm) reqForm.classList.remove("hidden");
  if (reqSentBox) reqSentBox.classList.add("hidden");
  hideInlineError("req-id-error");

  document.getElementById("req-book-id").value = String(book.id);
  document.getElementById("req-modal-title").textContent = book.title;
  document.getElementById("req-modal-meta").textContent = `by ${book.author} · Shared by ${book.owner} (${book.city})`;

  const isAvailable = book.status === "Available";
  const eyebrowEl = document.getElementById("req-modal-eyebrow");
  const btnTextEl = document.getElementById("req-submit-btn-text");
  if (eyebrowEl) {
    eyebrowEl.textContent = isAvailable ? t("req_eyebrow_request") : t("req_eyebrow_waitlist");
  }
  if (btnTextEl) {
    btnTextEl.textContent = isAvailable ? t("req_btn_request") : t("req_btn_waitlist");
  }

  const handoffEl = document.getElementById("req-handoff");
  if (handoffEl) {
    handoffEl.value =
      book.city === "Nationwide Mail"
        ? "Japan Post Mail (Click Post ¥185 - Receiver Pays)"
        : "Local Station Handoff (Free)";
  }
  toggleRequestPostalNote();
  openModal("request-modal");
}

function toggleRequestPostalNote() {
  const handoffEl = document.getElementById("req-handoff");
  const postalNoteEl = document.getElementById("req-postal-note");
  const stationInputEl = document.getElementById("req-station");
  if (!handoffEl || !stationInputEl) return;

  const isJapanPost = handoffEl.value.includes("Japan Post Mail");
  if (postalNoteEl) {
    postalNoteEl.classList.toggle("hidden", !isJapanPost);
  }

  if (isJapanPost) {
    stationInputEl.value = "";
    stationInputEl.disabled = true;
    stationInputEl.required = false;
    stationInputEl.classList.add("opacity-50", "bg-stone-100", "cursor-not-allowed");
  } else {
    stationInputEl.disabled = false;
    stationInputEl.required = true;
    stationInputEl.classList.remove("opacity-50", "bg-stone-100", "cursor-not-allowed");
  }
}

// After a refused request: true if the book is no longer Available on the
// server (another member requested it first).
async function bookWasTaken(bookId) {
  try {
    const snap = await withTimeout(getDoc(doc(db, "artifacts", appId, "public", "data", "books", String(bookId))));
    return snap.exists() && snap.data().status !== "Available";
  } catch {
    return false;
  }
}

async function submitBookRequest(event) {
  event.preventDefault();
  const bookId = String(document.getElementById("req-book-id").value);
  const requesterMemberId = document.getElementById("req-member-id").value.trim().toUpperCase();
  const memberName = document.getElementById("req-member-name").value.trim();
  const contact = document.getElementById("req-contact").value.trim().toLowerCase();
  const handoff = document.getElementById("req-handoff").value;
  const station = document.getElementById("req-station").value.trim() || "Japan Post Mail";

  if (isOffline()) {
    showInlineError("req-id-error", "req-id-error-text", t("err_offline"), false);
    return;
  }
  const memberCheck = await verifyExistingMember(requesterMemberId, contact);
  if (!memberCheck.valid) {
    if (memberCheck.reason === "email_mismatch") {
      showInlineError("req-id-error", "req-id-error-text", t("err_member_email_mismatch"), false);
    } else if (memberCheck.reason === "connection" || memberCheck.reason === "offline") {
      showInlineError("req-id-error", "req-id-error-text", t("err_connection"), false);
    } else {
      showInlineError("req-id-error", "req-id-error-text", t("err_member_not_found"), true);
    }
    return;
  }
  hideInlineError("req-id-error");

  const book = books.find((b) => String(b.id) === bookId);
  if (!book) return;

  const wasAvailable = book.status === "Available";
  const nowTs = Date.now();

  if (!db || !currentUser) {
    showInlineError("req-id-error", "req-id-error-text", t("err_save_failed"), false);
    return;
  }
  // One batch: the book move (for a Request), its history step and the
  // request's three records: the full one (only the requester and the
  // organizer can read it), the owner's view (name and handoff, no email or
  // Member ID) and, for a Request, the email the owner may use while it's
  // live. The owner's email is never looked up here.
  const reqId = `${nowTs}_${Math.random().toString(36).slice(2, 7)}`;
  const type = wasAvailable ? "Request" : "Waitlist";
  const fields = { bookId: String(book.id), bookTitle: book.title, type, requesterName: memberName, handoff, station, createdAt: nowTs, requestedAt: serverTimestamp() };
  try {
    const batch = writeBatch(db);
    if (wasAvailable) {
      batch.update(doc(db, "artifacts", appId, "public", "data", "books", String(book.id)), { status: "Requested", lastEvent: "requested", lastEventAt: serverTimestamp() });
      addBookEvent(batch, book.id, "requested");
    } else {
      // Joining a waitlist doesn't change the book: its history step goes
      // with the waitlist request (same ID, the rules check it).
      addBookEvent(batch, book.id, "waitlisted", reqId);
      eventCache.delete(String(book.id));
    }
    batch.set(doc(db, "artifacts", appId, "public", "data", "requests", reqId), {
      ...fields,
      tier: book.tier || "lend",
      owner: book.owner || "",
      requesterMemberId,
      requesterContact: contact
    });
    batch.set(doc(db, "artifacts", appId, "public", "data", "owner_requests", reqId), fields);
    if (wasAvailable) {
      batch.set(doc(db, "artifacts", appId, "public", "data", "request_contacts", reqId), {
        bookId: String(book.id),
        requesterContact: contact,
        requestedAt: serverTimestamp()
      });
    }
    await withTimeout(batch.commit());
  } catch (err) {
    console.error("Cloud request save error:", err?.code, err?.message, err);
    // The rules refuse a second request for a book that was just requested.
    const taken = wasAvailable && err?.code === "permission-denied" && (await bookWasTaken(book.id));
    showInlineError("req-id-error", "req-id-error-text", taken ? t("req_err_just_taken") : saveErrorText(err), false);
    return;
  }
  if (wasAvailable) {
    book.status = "Requested";
    renderBooks();
  }

  // The owner's alert goes through the circle's mail helper (it knows the
  // owner's address; this page doesn't). The requester's own copy is sent
  // from here: it only needs their own address.
  const helper = await callMailHelper("request", { requestId: reqId });
  const ownerAlerted = Boolean(helper?.ok && helper.sent);
  let directEmailSent = false;
  let emailErrorReason = "";
  const requestTemplateId = EMAILJS_REQUEST_TEMPLATE_ID || EMAILJS_TEMPLATE_ID;
  if (emailjs && EMAILJS_PUBLIC_KEY && EMAILJS_SERVICE_ID && requestTemplateId && contact.includes("@")) {
    try {
      await emailjs.send(
        EMAILJS_SERVICE_ID,
        requestTemplateId,
        {
          to_name: memberName,
          to_email: contact,
          email_intro: wasAvailable
            ? `Your request for "${book.title}" has been sent to ${book.owner}. Here are your handoff details:`
            : `You're on the waitlist for "${book.title}". We'll email you when it's available again.`,
          ...mailExtras({
            subject: wasAvailable ? `Your request for "${book.title}"` : `You're on the waitlist for "${book.title}"`,
            rows: [["Book", book.title], ["Shared by", book.owner], ["Handoff", handoff], ["Station / City", station]],
            footer: wasAvailable
              ? `${book.owner} will email you to arrange the handoff. You can follow it on your My page.`
              : `First come, first served: when it's back, tap Request now on your My page.`
          }),
          book_title: book.title,
          owner_name: book.owner,
          owner_email: "",
          requester_name: memberName,
          requester_contact: contact,
          handoff_method: handoff,
          station_or_city: station,
          reply_to: CIRCLE_EMAIL || contact
        },
        { publicKey: EMAILJS_PUBLIC_KEY }
      );
      directEmailSent = true;
    } catch (err) {
      console.error("EmailJS requester confirmation error:", err);
      emailErrorReason = err?.text || err?.message || "EmailJS delivery blocked";
    }
  }

  if (ENABLE_FORMSPREE_OTHER_FORMS && FORMSPREE_ENDPOINT) {
    try {
      await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _subject: `[Book & Chai] ${wasAvailable ? "Book Request" : "Waitlist"}: ${book.title} → Owner: ${book.owner}`,
          type: wasAvailable ? "Book Request" : "Waitlist",
          bookTitle: book.title,
          bookAuthor: book.author,
          owner: book.owner,
          requesterMemberId,
          requesterName: memberName,
          requesterContact: contact,
          handoffMethod: handoff,
          stationOrCity: station,
          ownerAlerted
        })
      });
    } catch (err) {
      console.error("Formspree request log error:", err);
    }
  }
  const reqForm = document.getElementById("req-form");
  const reqSentBox = document.getElementById("req-sent-box");
  const reqSentStatus = document.getElementById("req-sent-status");

  if (reqForm) {
    reqForm.reset();
    toggleRequestPostalNote();
    reqForm.classList.add("hidden");
  }

  if (reqSentStatus) {
    if (directEmailSent) {
      reqSentStatus.className = "text-xs text-forest font-medium mt-1.5 leading-relaxed";
      reqSentStatus.textContent =
        currentLang === "ja"
          ? `✓ 「${book.title}」のリクエストメールを送信しました。`
          : `✓ Email sent for "${book.title}".`;
    } else if (emailErrorReason) {
      reqSentStatus.className = "text-xs text-terracotta font-medium mt-1.5 leading-relaxed";
      reqSentStatus.textContent = fillTemplate(t("req_email_failed"), { reason: emailErrorReason });
    } else {
      reqSentStatus.className = "text-xs text-ink mt-1.5 leading-relaxed";
      reqSentStatus.textContent =
        currentLang === "ja"
          ? `✓ 「${book.title}」のリクエストを受け付けました。`
          : `✓ Request submitted for "${book.title}".`;
    }
  }

  if (reqSentBox) {
    reqSentBox.classList.remove("hidden");
  }

  showToast(
    t(wasAvailable ? "req_toast_request_title" : "req_toast_waitlist_title"),
    fillTemplate(t(wasAvailable ? "req_toast_request_msg" : "req_toast_waitlist_msg"), { title: book.title })
  );
}

// Next member number from the shared counter, or null if it can't be read.
// There is deliberately no random fallback: a made-up number could clash
// with an existing member's ID.
// The rules accept at most one bump every few seconds (stamped with the
// server's clock in bumpedAt), so if two people join at once, wait and retry.
async function getNextSequentialMemberNumber() {
  if (!db || !currentUser) return null;
  const statsRef = doc(db, "artifacts", appId, "public", "data", "meta", "circle_stats");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await withTimeout(runTransaction(db, async (tx) => {
        const snap = await tx.get(statsRef);
        const currentCount = snap.exists() ? Number(snap.data().memberCount || 0) : 0;
        const updated = currentCount + 1;
        tx.set(statsRef, { memberCount: updated, updatedAt: Date.now(), bumpedAt: serverTimestamp() }, { merge: true });
        return updated;
      }));
    } catch (err) {
      console.error("Member counter error:", err?.code, err?.message, err);
      if (err?.code !== "permission-denied" || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 4000));
    }
  }
  return null;
}

// Issue a Member ID that isn't already in use. If the counter was reset (or
// two IDs would otherwise clash), skip forward to the next free number.
async function issueFreeMemberId(prefix) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const n = await getNextSequentialMemberNumber();
    if (n === null) return null;
    const candidate = `BC-${prefix}-${String(n).padStart(3, "0")}`;
    try {
      const existing = await getDoc(doc(db, "artifacts", appId, "public", "data", "member_directory", candidate));
      if (!existing.exists()) return candidate;
      console.warn("Member ID already in use, trying the next number:", candidate);
    } catch (err) {
      console.error("Member ID check error:", err?.code, err?.message, err);
      return null;
    }
  }
  return null;
}

// Reserve the email before issuing an ID. member_emails can only be created,
// never read, by visitors, so an existing email shows up as a denied create and
// nobody can look up who is registered.
async function claimMemberEmail(email) {
  if (!db || !(await ensureSignedIn())) return "error";
  try {
    const ref = doc(db, "artifacts", appId, "public", "data", "member_emails", await emailKey(email));
    await withTimeout(setDoc(ref, { createdAt: Date.now() }));
    return "new";
  } catch (err) {
    if (err?.code === "timeout") return "timeout";
    if (err?.code === "permission-denied") {
      // A refusal means "already registered" only if this visitor is properly
      // signed in. Check with a read every signed-in visitor is allowed; if that
      // fails too, it's a sign-in/connection problem, not a taken email.
      try {
        await getDoc(doc(db, "artifacts", appId, "public", "data", "meta", "circle_stats"));
        return "taken";
      } catch (checkErr) {
        console.error("Email reservation refused and sign-in check failed:", checkErr?.code, checkErr?.message);
        return "error";
      }
    }
    console.error("Email reservation error:", err?.code, err?.message, err);
    return "error";
  }
}

// Make sure this visitor has an anonymous sign-in before writing.
async function ensureSignedIn() {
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

const ALL_MODAL_IDS = ["request-modal", "add-book-modal", "invite-modal", "confirm-status-modal", "contact-modal", "mail-modal", "login-modal", "my-page-modal", "progress-modal"];

// Fill a message template like "Hello {name}".
function fillTemplate(text, values) {
  return text.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? "");
}

// Open the Contact form from an error message, pre-filled so the organizer
// knows what went wrong and the person doesn't have to retype it.
function openContactForm(prefill = {}) {
  ALL_MODAL_IDS.forEach((id) => closeModal(id));
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el && val) el.value = val;
  };
  set("contact-name", prefill.name);
  set("contact-email", prefill.email);
  set("contact-message", prefill.message);
  openModal("contact-modal");
}

// Append a "Contact us →" link after a message element's text.
function appendContactLink(el, prefill) {
  if (!el) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ml-1 font-semibold underline underline-offset-2 text-terracotta hover:text-ink cursor-pointer";
  btn.textContent = t("contact_link");
  btn.addEventListener("click", () => openContactForm(prefill));
  el.append(" ", btn);
}

function showInviteError(message, contactPrefill = null) {
  const el = document.getElementById("inv-error");
  if (!el) return;
  el.textContent = message;
  if (message && contactPrefill) appendContactLink(el, contactPrefill);
  el.classList.toggle("hidden", !message);
}

async function submitInviteRequest(event) {
  event.preventDefault();
  const name = document.getElementById("inv-name").value.trim();
  const email = document.getElementById("inv-email").value.trim().toLowerCase();
  const phone = document.getElementById("inv-phone").value.trim();
  const city = document.getElementById("inv-city").value.trim();
  const vouch = document.getElementById("inv-vouch").value.trim();
  const bookIdea = document.getElementById("inv-book").value.trim();

  const submitBtn = document.querySelector("#inv-form button[type='submit']");
  showInviteError("");
  if (isOffline()) {
    showInviteError(t("err_offline"));
    return;
  }
  if (submitBtn) submitBtn.disabled = true;
  const claim = await claimMemberEmail(email);
  if (submitBtn) submitBtn.disabled = false;
  if (claim !== "new") {
    if (claim === "timeout") {
      showInviteError(t("err_timeout"));
    } else if (claim === "taken") {
      showInviteError(t("inv_err_exists"), {
        name,
        email,
        message: fillTemplate(t("contact_prefill_join_exists"), { email })
      });
    } else {
      showInviteError(t("inv_err_unavailable"));
    }
    return;
  }

  const prefix = (name.replace(/[^A-Za-z]/g, "").toUpperCase() + "READ").slice(0, 4);
  const memberId = await issueFreeMemberId(prefix);
  if (!memberId) {
    showInviteError(t("inv_err_save_failed"), {
      name,
      email,
      message: fillTemplate(t("contact_prefill_join_failed"), { email })
    });
    return;
  }
  lastIssuedMemberId = memberId;
  lastIssuedEmail = email;

  // 1) Activate the ID first. Only email it to the person once it works.
  try {
    if (!db || !currentUser) throw new Error(!db ? "database not configured" : "not signed in to database");
    const dirRef = doc(db, "artifacts", appId, "public", "data", "member_directory", memberId);
    await withTimeout(setDoc(dirRef, { memberId, emailHash: await emailKey(email), name, createdAt: Date.now() }));
  } catch (err) {
    console.error("Member directory save error:", err?.code, err?.message, err);
    showInviteError(t("inv_err_save_failed"), {
      name,
      email,
      message: fillTemplate(t("contact_prefill_join_failed"), { email })
    });
    return;
  }

  // 2) Send the welcome email with the now-active ID.
  let autoEmailSent = false;
  let autoEmailErr = "";
  if (emailjs && EMAILJS_PUBLIC_KEY && EMAILJS_SERVICE_ID && EMAILJS_TEMPLATE_ID) {
    try {
      await emailjs.send(
        EMAILJS_SERVICE_ID,
        EMAILJS_TEMPLATE_ID,
        {
          to_name: name,
          to_email: email,
          member_id: memberId,
          city
        },
        { publicKey: EMAILJS_PUBLIC_KEY }
      );
      autoEmailSent = true;
    } catch (err) {
      console.error("EmailJS send error:", err);
      autoEmailErr = err?.text || err?.message || "EmailJS delivery failed";
    }
  }

  let formspreeLogged = false;
  if (ENABLE_FORMSPREE_OTHER_FORMS && FORMSPREE_ENDPOINT) {
    try {
      const res = await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _subject: `[Book & Chai] New Member Joined: ${name} (${memberId})`,
          memberId,
          name,
          email,
          phone,
          city,
          vouch,
          bookIdea: bookIdea || "Not specified"
        })
      });
      formspreeLogged = res.ok;
    } catch (err) {
      console.error("Formspree invite log error:", err);
    }
  }

  // 3) Save the organizer's record, including whether the email went out.
  let cloudSaveErr = "";
  {
    try {
      const memberRef = doc(db, "artifacts", appId, "public", "data", "members", memberId);
      await withTimeout(setDoc(memberRef, {
        memberId,
        name,
        email,
        phone,
        city,
        vouch,
        bookIdea,
        welcomeEmailSent: autoEmailSent,
        welcomeEmailError: autoEmailErr,
        formspreeLogged,
        createdAt: Date.now()
      }));
    } catch (err) {
      console.error("Cloud member save error:", err?.code, err?.message, err);
      cloudSaveErr = err?.code || err?.message || "save failed";
    }
  }

  const issuedBox = document.getElementById("inv-issued-box");
  const issuedIdEl = document.getElementById("inv-issued-id");
  const autoStatusEl = document.getElementById("inv-auto-email-status");
  const invForm = document.getElementById("inv-form");

  if (issuedIdEl) issuedIdEl.textContent = memberId;
  if (autoStatusEl) {
    if (autoEmailSent) {
      autoStatusEl.className = "text-[11px] text-forest font-medium mt-2";
      autoStatusEl.textContent =
        currentLang === "ja"
          ? `✓ ${email} 宛にメールを送信しました。`
          : `✓ Email sent to ${email}.`;
    } else if (autoEmailErr) {
      autoStatusEl.className = "text-[11px] text-terracotta font-medium mt-2";
      autoStatusEl.textContent = fillTemplate(t("inv_email_failed"), { reason: autoEmailErr });
    } else {
      autoStatusEl.textContent = "";
    }
  }
  if (cloudSaveErr && autoStatusEl) {
    autoStatusEl.className = "text-[11px] text-terracotta font-medium mt-2";
    autoStatusEl.textContent = t("inv_warn_record_failed");
    appendContactLink(autoStatusEl, {
      name,
      email,
      message: fillTemplate(t("contact_prefill_record_failed"), { id: memberId })
    });
  }
  if (issuedBox) issuedBox.classList.remove("hidden");
  if (invForm) {
    invForm.reset();
    invForm.classList.add("hidden");
  }

  showToast("Member ID Issued", `Your ID is ${memberId}. Keep it handy to list books!`);
}

function copyIssuedId() {
  const idText = document.getElementById("inv-issued-id")?.textContent || lastIssuedMemberId;
  if (!idText) return;
  const tempInput = document.createElement("input");
  tempInput.value = idText;
  document.body.appendChild(tempInput);
  tempInput.select();
  document.execCommand("copy");
  document.body.removeChild(tempInput);
  showToast("Copied", `${idText} copied to clipboard.`);
}

function useIssuedIdToAddBook() {
  const idText = document.getElementById("inv-issued-id")?.textContent || lastIssuedMemberId;
  closeModal("invite-modal");
  openModal("add-book-modal");
  const idField = document.getElementById("new-member-id");
  if (idField && idText) {
    idField.value = idText;
  }
}

async function submitNewBook(event) {
  event.preventDefault();
  const memberId = document.getElementById("new-member-id").value.trim().toUpperCase();
  const ownerEmail = document.getElementById("new-owner-email").value.trim().toLowerCase();

  if (isOffline()) {
    showInlineError("add-id-error", "add-id-error-text", t("err_offline"), false);
    return;
  }
  const memberCheck = await verifyExistingMember(memberId, ownerEmail);
  if (!memberCheck.valid) {
    if (memberCheck.reason === "email_mismatch") {
      showInlineError("add-id-error", "add-id-error-text", t("err_member_email_mismatch"), false);
    } else if (memberCheck.reason === "connection" || memberCheck.reason === "offline") {
      showInlineError("add-id-error", "add-id-error-text", t("err_connection"), false);
    } else {
      showInlineError("add-id-error", "add-id-error-text", t("err_member_not_found"), true);
    }
    return;
  }

  hideInlineError("add-id-error");

  const title = document.getElementById("new-title").value.trim();
  const author = document.getElementById("new-author").value.trim();
  const tier = document.getElementById("new-tier").value;
  const city = document.getElementById("new-city").value.trim();
  const owner = document.getElementById("new-owner").value.trim();
  const note =
    document.getElementById("new-note").value.trim() ||
    "Clean copy — happy to share with fellow readers in the circle.";

  const coverBg = COVER_PALETTES[books.length % COVER_PALETTES.length];

  const bookId = String(Date.now());
  const newBook = {
    id: bookId,
    title,
    author,
    tier,
    genre: tier === "pass-along" ? "Pass Along" : "Lend · 30d",
    city,
    owner, // display name only: email and Member ID go to the private book_contacts
    status: "Available",
    coverBg,
    note,
    createdAt: Date.now(),
    lastEvent: "listed",
    lastEventAt: serverTimestamp()
  };

  // Save first; the live shelf listener shows the book once it's stored.
  try {
    if (!db || !currentUser) throw new Error("database unavailable");
    const batch = writeBatch(db);
    batch.set(doc(db, "artifacts", appId, "public", "data", "books", bookId), newBook);
    batch.set(doc(db, "artifacts", appId, "public", "data", "book_contacts", bookId), {
      ownerMemberId: memberId,
      ownerEmail,
      updatedAt: Date.now()
    });
    addBookEvent(batch, bookId, "listed");
    await withTimeout(batch.commit());
  } catch (err) {
    console.error("Cloud new book error:", err?.code, err?.message, err);
    showInlineError("add-id-error", "add-id-error-text", saveErrorText(err), false);
    return;
  }

  if (ENABLE_FORMSPREE_OTHER_FORMS && FORMSPREE_ENDPOINT) {
    try {
      await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _subject: `[Book & Chai] New Book Added: ${title}`,
          memberId,
          title,
          author,
          tier,
          city,
          owner,
          ownerEmail,
          note
        })
      });
    } catch (err) {
      console.error("Formspree new book error:", err);
    }
  }

  event.target.reset();
  showSharePanel(bookId, title);
}

// ---------- sharing ----------
// Link to one book: opens the shelf and highlights it (see highlightSharedBook).
function bookShareUrl(bookId) {
  const url = new URL(window.location.pathname, window.location.origin);
  url.searchParams.set("book", bookId);
  return url.toString();
}

function showSharePanel(bookId, title) {
  const url = bookShareUrl(bookId);
  const text = fillTemplate(t("share_text"), { title });
  document.getElementById("add-book-form").classList.add("hidden");
  document.getElementById("add-shared-box").classList.remove("hidden");
  document.getElementById("add-shared-title").textContent = fillTemplate(t("share_published"), { title });
  document.getElementById("add-share-url").value = url;

  const nativeBtn = document.getElementById("share-native-btn");
  nativeBtn.classList.toggle("hidden", typeof navigator.share !== "function");
  nativeBtn.onclick = () => navigator.share({ title: "Book & Chai", text, url }).catch(() => {});
  document.getElementById("share-copy-btn").onclick = () => copyText(url);
}

function hideSharePanel() {
  document.getElementById("add-shared-box")?.classList.add("hidden");
  document.getElementById("add-book-form")?.classList.remove("hidden");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const tmp = document.createElement("textarea");
    tmp.value = text;
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand("copy");
    tmp.remove();
  }
  showToast(t("share_copied_title"), text);
}

// Someone opened a shared link (?book=ID): once the shelf loads, scroll to
// that book, highlight it, and welcome them with a Join link.
const sharedBookId = new URLSearchParams(window.location.search).get("book");
let sharedBookShown = false;
let sharedHighlightUntil = 0; // kept through shelf refreshes until this time
function highlightSharedBook() {
  if (!sharedBookId || sharedBookShown) return;
  const book = books.find((b) => String(b.id) === sharedBookId);
  if (!book) return;
  const card = [...document.querySelectorAll("[data-book-card]")].find((el) => el.dataset.bookCard === sharedBookId);
  if (!card) return;
  sharedBookShown = true;
  document.getElementById("shared-banner-text").textContent = fillTemplate(t("share_banner"), { title: book.title, owner: book.owner });
  document.getElementById("shared-banner").classList.remove("hidden");
  sharedHighlightUntil = Date.now() + 6000;
  card.classList.add("is-shared");
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => renderBooks(), 6100); // re-render without the highlight
}

// Report status: a logged-in member tells the owner and the organizer that
// a book's status looks wrong (a check-in, with an optional note). Owners
// change their own books' status on My page, so on their own book this
// shows a link there instead.
function openConfirmStatusModal(bookId) {
  const book = books.find((b) => String(b.id) === String(bookId));
  if (!book) return;
  if (!currentMember) {
    requireLogin("login_reason_confirm", () => openConfirmStatusModal(bookId));
    return;
  }
  document.getElementById("confirm-book-id").value = String(book.id);
  document.getElementById("confirm-modal-title").textContent = book.title;
  document.getElementById("confirm-modal-meta").textContent = fillTemplate(t("conf_meta"), { owner: book.owner || "", status: statusLabel(book.status) });
  hideInlineError("confirm-error");
  const own = isMyBook(book);
  document.getElementById("confirm-own-note")?.classList.toggle("hidden", !own);
  document.getElementById("confirm-form")?.classList.toggle("hidden", own);
  openModal("confirm-status-modal");
}

async function submitConfirmStatus(event) {
  event.preventDefault();
  const bookId = String(document.getElementById("confirm-book-id").value);
  const note = document.getElementById("confirm-note").value.trim().slice(0, 500);
  const book = books.find((b) => String(b.id) === bookId);
  if (!book || isMyBook(book)) return;
  if (!currentMember) {
    requireLogin("login_reason_confirm", () => openConfirmStatusModal(bookId));
    return;
  }
  if (isOffline()) {
    showInlineError("confirm-error", "confirm-error-text", t("err_offline"), false);
    return;
  }
  hideInlineError("confirm-error");
  const btn = event.target.querySelector("button[type='submit']");
  if (btn) btn.disabled = true;
  const result = await applyStatusChange({ book, action: "flag-checkin", member: currentMember, note });
  if (btn) btn.disabled = false;
  if (!result.ok) {
    if (result.err?.code === "permission-denied" && (await loginExpired())) {
      closeModal("confirm-status-modal");
      return;
    }
    showInlineError("confirm-error", "confirm-error-text", result.error === "connection" ? t("err_connection") : saveErrorText(result.err), false);
    return;
  }
  showToast(t("conf_checkin_title"), t("conf_checkin_logged"));
  event.target.reset();
  closeModal("confirm-status-modal");
}

// Change a book's status as a verified member (the My page buttons), or
// log a check-in (Report status). Saves the book, its history step and, on a Pass Along
// handover, the new holder's private record in one batch; then logs the
// organizer's status confirmation.
// Returns { ok: true, isCheckInFlag } or { ok: false, error, err }.
// Extra values for the generic EmailJS template (subject, a details box and a
// footer line), so each email can say its own thing. Values are escaped: the
// template shows {{{details_html}}} as HTML.
function mailExtras({ subject, rows, footer }) {
  const box = rows
    .filter(([, v]) => v)
    .map(([k, v]) => `<div><strong>${escapeHtml(k)}:</strong> ${escapeHtml(String(v))}</div>`)
    .join("");
  return {
    subject: `Book & Chai: ${subject}`,
    details_html: box
      ? `<div style="background-color:#FFFFFF;border:1px solid #E3DDD2;padding:14px 18px;margin-bottom:16px;font-family:system-ui,sans-serif;font-size:13px;line-height:1.7;">${box}</div>`
      : "",
    footer_note: footer
  };
}

function siteUrl() {
  return `${location.origin}${location.pathname}`.replace(/index\.html$/, "");
}

// The book is back on the shelf: the circle's mail helper emails everyone on
// its waitlist (first come, first served; they request it from My page).
// Only the helper can see waitlisters' addresses; it checks that this member
// owns the book and that it really just became Available. Best effort:
// returns how many were emailed.
async function notifyWaitlist(book) {
  const res = await callMailHelper("available", { bookId: String(book.id) });
  return res?.ok ? Number(res.sent) || 0 : 0;
}

async function applyStatusChange({ book, action, member, recipientEmail = "", note = "" }) {
  const isCheckInFlag = action === "flag-checkin";
  const isLendBook = book.tier !== "pass-along";
  // The member's email was already checked against their ID. Only the
  // owner can read the book's private record, so that read is the owner check.
  const owns = await ownsBook(book, member);
  const isOwner = owns === true;

  if (!isCheckInFlag && isLendBook && !isOwner) {
    return { ok: false, error: owns === false ? "lend_owner_only" : "connection" };
  }

  // Work out the new values without touching the shelf until they're saved.
  // Borrower emails are recorded only in the admin-only confirmation.
  const updated = { status: book.status, owner: book.owner };
  // Only the owner records the borrower's email (organizer-only record).
  if (action !== "mark-borrowed" || !isOwner) recipientEmail = "";
  // Pass Along handover: whoever marks the book Available again becomes its holder.
  let handover = false;
  let eventType = "";
  if (action === "mark-borrowed") {
    updated.status = "Borrowed";
    eventType = "handed_over";
  } else if (action === "mark-available") {
    updated.status = "Available";
    eventType = book.status === "Borrowed" ? (isLendBook ? "returned" : "passed_along") : "available";
    handover = !isLendBook && !isOwner && book.status !== "Available";
    if (handover) {
      updated.owner = member.name || book.owner;
    }
  }
  // Nothing to change (e.g. marking an Available book Available): the rules
  // only accept a stamp with a real move, so say so instead of saving.
  if (!isCheckInFlag && updated.status === book.status) {
    return { ok: false, error: "same_status" };
  }
  let waitlistNotified = 0;

  const nowTs = Date.now();
  const confId = `${nowTs}_${Math.random().toString(36).slice(2, 7)}`;
  const failed = (err, what) => {
    console.error(what, err?.code, err?.message, err);
    return { ok: false, error: "save", err };
  };

  if (!db || !currentUser) return failed(new Error("database unavailable"), "Status update skipped:");

  const confirmation = {
    bookId: String(book.id),
    bookTitle: book.title,
    tier: book.tier || "lend",
    actionType: isCheckInFlag ? "checkin_flag" : action,
    followUpRequired: isCheckInFlag,
    followUpNote: isCheckInFlag ? note || "Admin needs to follow up" : "",
    newStatus: updated.status,
    verifiedByEmail: member.email,
    memberId: member.id,
    recipientEmail,
    confirmedAt: nowTs
  };
  const confRef = doc(db, "artifacts", appId, "public", "data", "confirmations", confId);

  if (isCheckInFlag) {
    // For a check-in flag the confirmation IS the action; its history step goes with it.
    try {
      const batch = writeBatch(db);
      batch.set(confRef, confirmation);
      // What the owner sees on My page: the note, not who sent it.
      batch.set(doc(db, "artifacts", appId, "public", "data", "checkin_notes", confId), {
        bookId: String(book.id),
        note,
        at: serverTimestamp()
      });
      addBookEvent(batch, book.id, "checkin", confId);
      await withTimeout(batch.commit());
    } catch (err) {
      return failed(err, "Cloud check-in flag error:");
    }
  } else {
    try {
      const bookRef = doc(db, "artifacts", appId, "public", "data", "books", String(book.id));
      const activity = { lastEvent: action === "mark-borrowed" ? "borrowed" : "available", lastEventAt: serverTimestamp() };
      const batch = writeBatch(db);
      batch.update(bookRef, { ...updated, ...activity });
      if (handover) {
        batch.set(doc(db, "artifacts", appId, "public", "data", "book_contacts", String(book.id)), {
          ownerMemberId: member.id,
          ownerEmail: member.email,
          updatedAt: nowTs
        });
      }
      addBookEvent(batch, book.id, eventType);
      await withTimeout(batch.commit());
    } catch (err) {
      return failed(err, "Cloud status sync error:");
    }
    const becameAvailable = updated.status === "Available" && book.status !== "Available";
    Object.assign(book, updated);
    renderBooks();
    renderMyPage();

    try {
      await withTimeout(setDoc(confRef, confirmation));
    } catch (err) {
      console.error("Cloud confirmation log error:", err?.code, err?.message, err);
    }
    if (becameAvailable) {
      waitlistNotified = await notifyWaitlist(book);
    }
  }

  if (ENABLE_FORMSPREE_OTHER_FORMS && FORMSPREE_ENDPOINT) {
    try {
      await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _subject: `[Book & Chai] Status Updated (${book.status}): ${book.title}`,
          bookTitle: book.title,
          newStatus: book.status,
          verifiedByEmail: member.email,
          memberId: member.id,
          recipientEmail: recipientEmail || "Not specified"
        })
      });
    } catch (err) {
      console.error("Formspree status log error:", err);
    }
  }

  return { ok: true, isCheckInFlag, waitlistNotified };
}

async function submitContactForm(event) {
  event.preventDefault();
  const name = document.getElementById("contact-name").value.trim();
  const email = document.getElementById("contact-email").value.trim();
  const topic = document.getElementById("contact-topic").value;
  const message = document.getElementById("contact-message").value.trim();

  if (FORMSPREE_ENDPOINT) {
    try {
      await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          _subject: `[Book & Chai Contact] ${topic} — from ${name}`,
          name,
          email,
          topic,
          message
        })
      });
    } catch (err) {
      console.error("Formspree contact error:", err);
    }
  }

  showToast("Message Sent", "Thank you! We will reply to your email shortly.");
  event.target.reset();
  closeModal("contact-modal");
}

function showToast(title, message) {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className =
    "pointer-events-auto bg-ink text-cream p-4 rounded-sm shadow-lg border border-hairline transition-all duration-300 transform translate-y-2 opacity-0";
  toast.innerHTML = `
    <div class="flex items-start justify-between gap-3">
      <div>
        <p class="toast-title font-medium text-xs uppercase tracking-wider text-cream"></p>
        <p class="toast-message text-xs text-cream/85 mt-1 leading-relaxed"></p>
      </div>
      <button type="button" class="toast-close text-cream/70 hover:text-cream text-xs cursor-pointer">✕</button>
    </div>
  `;
  // Titles and messages can contain book titles or names: set them as text.
  toast.querySelector(".toast-title").textContent = title;
  toast.querySelector(".toast-message").textContent = message;
  toast.querySelector(".toast-close").addEventListener("click", () => toast.remove());
  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.remove("translate-y-2", "opacity-0");
  });

  setTimeout(() => {
    toast.classList.add("opacity-0", "translate-y-2");
    setTimeout(() => toast.remove(), 300);
  }, 4500);
}

window.setLanguage = setLanguage;
window.openModal = openModal;
window.closeModal = closeModal;
window.switchToInviteModal = switchToInviteModal;
window.switchFromRequestToInviteModal = switchFromRequestToInviteModal;
window.setTierFilter = setTierFilter;
window.resetFilters = resetFilters;
window.renderBooks = renderBooks;
window.onShelfFilterChange = onShelfFilterChange;
window.openRequestModal = openRequestModal;
window.toggleRequestPostalNote = toggleRequestPostalNote;
window.submitBookRequest = submitBookRequest;
window.submitInviteRequest = submitInviteRequest;
window.copyIssuedId = copyIssuedId;
window.useIssuedIdToAddBook = useIssuedIdToAddBook;
window.loginWithIssuedId = loginWithIssuedId;
window.onShelfAddClick = onShelfAddClick;
window.submitNewBook = submitNewBook;
window.openConfirmStatusModal = openConfirmStatusModal;
window.submitConfirmStatus = submitConfirmStatus;
window.submitContactForm = submitContactForm;
window.submitLogin = submitLogin;
window.logoutMember = logoutMember;
window.onMemberNavClick = onMemberNavClick;
window.openMyPage = openMyPage;
window.openProgressModal = openProgressModal;

window.addEventListener("click", (e) => {
  ALL_MODAL_IDS.forEach((id) => {
    const modal = document.getElementById(id);
    if (modal && e.target === modal) closeModal(id);
  });

});

window.addEventListener("DOMContentLoaded", () => {
  memberChecked = false;
  document.getElementById("share-add-another")?.addEventListener("click", hideSharePanel);
  document.getElementById("shelf-more")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-page]");
    if (!btn || btn.disabled) return;
    goToShelfPage(Number(btn.dataset.page));
  });
  // Refresh relative times ("5 minutes ago") once a minute.
  setInterval(() => {
    renderBooks();
    renderMyPage();
  }, 60000);
  document.getElementById("books-list")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-book-action]");
    if (!btn) return;
    if (btn.classList.contains("is-locked")) {
      showLockPopover(btn);
      return;
    }
    if (btn.dataset.bookAction === "request") openRequestModal(btn.dataset.bookId);
    else if (btn.dataset.bookAction === "confirm") openConfirmStatusModal(btn.dataset.bookId);
    else if (btn.dataset.bookAction === "share") shareBookFromCard(btn.dataset.bookId);
    else if (btn.dataset.bookAction === "progress") openProgressModal(btn.dataset.bookId);
    else if (btn.dataset.bookAction === "mine") openMyPage("books", btn.dataset.bookId);
    else if (btn.dataset.bookAction === "fav") toggleFavorite(btn.dataset.bookId);
  });
  document.getElementById("my-page-modal")?.addEventListener("click", (e) => {
    const tabBtn = e.target.closest("[data-my-tab]");
    if (tabBtn) setMyTab(tabBtn.dataset.myTab);
    const actionBtn = e.target.closest("[data-my-action]");
    if (actionBtn) onMyPageAction(actionBtn.dataset.myAction, actionBtn.dataset.bookId);
    // Page numbers under My books, My requests and Favourites.
    const pageBtn = e.target.closest("[data-page-list]");
    if (pageBtn && !pageBtn.disabled && pageBtn.dataset.pageList in myPages) {
      myPages[pageBtn.dataset.pageList] = Number(pageBtn.dataset.page);
      renderMyPage();
      document.querySelector("#my-page-modal .my-tabs")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }
  });
  renderMemberNav();
  showYouTubeLink();
  const yearEl = document.getElementById("footer-year");
  if (yearEl) yearEl.textContent = `© ${new Date().getFullYear()}`;
  setLanguage(currentLang);
  initCloudSync().finally(() => {
    memberChecked = true;
    renderLoginTicker();
  });
});
