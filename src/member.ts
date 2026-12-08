// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// The logged-in member: checking a Member ID, the saved session and the
// live listeners that keep My page up to date.

import { emailKey } from "./emailKey";
import { collection, doc, getDoc, onSnapshot, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { appId } from "./config";
import { currentUser, dataCol, db } from "./firebase";
import { ensureEvents, eventCache, eventStamp } from "./history";
import { renderMemberNav } from "./login";
import { latestRequestFor, myBooks, renderMyPage } from "./mypage";
import { claimHandedToMe } from "./myrequests";
import { bookById, renderBooks } from "./shelf";
import { closeModal } from "./ui";
import { toMillis, withTimeout } from "./util";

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
export async function ownsBook(book, member) {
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

export async function verifyExistingMember(memberIdInput, emailInput = "") {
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
export let currentMember = null; // { id, email, name }
let memberUnsubs = [];
export const memberData = { holderSince: new Map(), bookIds: new Set(), ownerRequests: [], myRequests: [], myReports: [], reportThreads: new Map(), ownerReports: new Map(), requesterEmails: new Map(), checkins: [], favorites: new Map(), loaded: false };
// Live lists of requests for each of my books (owner_requests: names and
// handoff only), one per book, as the rules allow.
let ownerRequestUnsubs = new Map(); // bookId -> unsubscribe
const ownerRequestsByBook = new Map(); // bookId -> rows
const checkinsByBook = new Map(); // bookId -> status reports (checkin_notes)
const ownerReportsByBook = new Map(); // bookId -> status message conversations (reports)
let reportThreadUnsubs = new Map(); // report id -> listener, for the messages I sent
export const NOTIF_SEEN_KEY = "bc_notif_seen_v1";

// Back from an earlier visit: use the saved login if it's still valid.
export async function loadMemberSession() {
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

export function setCurrentMember(member) {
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
    contactRows = rows;
    refreshOwnedBooks();
  }, "books");
  listen(query(dataCol("requests"), where("requesterMemberId", "==", me)), (rows) => {
    memberData.myRequests = rows;
    claimHandedToMe();
    // The shelf shows "On waitlist" for books I'm waiting for; their history
    // tells whether that round has ended.
    const waiting = rows.filter((r) => !r.cancelledAt).map((r) => bookById(r.bookId)).filter(Boolean);
    ensureEvents(waiting, renderBooks);
    renderBooks();
  }, "my requests");
  listen(query(dataCol("my_reports"), where("memberId", "==", me)), (rows) => {
    memberData.myReports = rows;
    syncReportThreads(rows);
  }, "my status messages");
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
    ownerReportsByBook.delete(bookId);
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
    // The conversations about this book's status messages (no Member IDs).
    const unsubReports = onSnapshot(
      query(dataCol("reports"), where("bookId", "==", bookId)),
      (snap) => {
        const rows = [];
        snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
        ownerReportsByBook.set(bookId, rows);
        memberData.ownerReports = new Map([...ownerReportsByBook.values()].flat().map((r) => [r.id, r]));
        renderMemberNav();
        renderMyPage();
      },
      (err) => console.error("My page status conversations error:", err?.code, err?.message, err)
    );
    ownerRequestUnsubs.set(bookId, () => {
      unsubEvents();
      unsubRequests();
      unsubCheckins();
      unsubReports();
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

// The conversation for each status message I sent (one live record each).
function syncReportThreads(rows) {
  const ids = new Set(rows.map((r) => String(r.id)));
  for (const [id, unsub] of reportThreadUnsubs) {
    if (ids.has(id)) continue;
    unsub();
    reportThreadUnsubs.delete(id);
    memberData.reportThreads.delete(id);
  }
  for (const id of ids) {
    if (reportThreadUnsubs.has(id)) continue;
    reportThreadUnsubs.set(
      id,
      onSnapshot(
        doc(db, "artifacts", appId, "public", "data", "reports", id),
        (snap) => {
          if (snap.exists()) memberData.reportThreads.set(id, { id, ...snap.data() });
          else memberData.reportThreads.delete(id);
          renderMemberNav();
          renderMyPage();
          renderBooks(); // Report status waits while this message is open
        },
        (err) => console.error("Status message conversation error:", err?.code, err?.message, err)
      )
    );
  }
}

// My books, from my private owner records. A Pass Along book I handed over
// (handoverRequestId) is no longer mine, even before its reader's page claims
// it; a Lend book I handed over still is (the record only says who has it).
// holderSince: when each record was last written (for a Pass Along book,
// when I became its holder; older owner notifications aren't mine).
let contactRows = [];
export function refreshOwnedBooks() {
  const owned = contactRows.filter((r) => !(r.handoverRequestId && bookById(r.id)?.tier === "pass-along"));
  const ids = new Set(owned.map((r) => String(r.id)));
  memberData.holderSince = new Map(owned.map((r) => [String(r.id), Number(r.updatedAt) || 0]));
  const changed = ids.size !== memberData.bookIds.size || [...ids].some((id) => !memberData.bookIds.has(id));
  memberData.bookIds = ids;
  if (changed) {
    syncOwnerRequestListeners();
    renderBooks();
  }
}

export function requesterEmail(req) {
  return (req && memberData.requesterEmails.get(req.id)) || "";
}

function stopMemberListeners() {
  memberUnsubs.forEach((fn) => fn());
  memberUnsubs = [];
  ownerRequestUnsubs.forEach((fn) => fn());
  ownerRequestUnsubs = new Map();
  ownerRequestsByBook.clear();
  checkinsByBook.clear();
  ownerReportsByBook.clear();
  reportThreadUnsubs.forEach((fn) => fn());
  reportThreadUnsubs = new Map();
  memberData.checkins = [];
  memberData.myReports = [];
  memberData.reportThreads = new Map();
  memberData.ownerReports = new Map();
  memberData.bookIds = new Set();
  memberData.holderSince = new Map();
  contactRows = [];
  memberData.ownerRequests = [];
  memberData.myRequests = [];
  memberData.requesterEmails = new Map();
  memberData.favorites = new Map();
  memberData.loaded = false;
}
