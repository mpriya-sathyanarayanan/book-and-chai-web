// @ts-nocheck  -- migrated from the single-file site; remove this line and add types gradually
// The logged-in member: checking a Member ID, the saved session and the
// live listeners that keep My page up to date.

import { emailKey } from "./emailKey";
import { collection, doc, getDoc, onSnapshot, query, serverTimestamp, setDoc, where, writeBatch } from "firebase/firestore";
import { appId } from "./config";
import { currentUser, dataCol, db, signedIn } from "./firebase";
import { endLiveEvents, ensureEvents, eventCache, setLiveEvents } from "./history";
import { renderMemberNav } from "./login";
import { latestRequestFor, myBooks, myBorrowing, renderMyPage } from "./mypage";
import { claimHandedToMe } from "./myrequests";
import { bookById, renderBooks } from "./shelf";
import { appState } from "./state";
import { toMillis, toMillisOrNull, withTimeout } from "./util";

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

  // Tapped while the page is still connecting: wait for it rather than
  // saying there's a connection problem.
  if (db && !currentUser) await withTimeout(signedIn, 15000).catch(() => false);
  if (!db || !currentUser) {
    return { valid: false, reason: "offline" };
  }

  try {
    const dirRef = doc(db, "artifacts", appId, "public", "data", "member_directory", normalizedId);
    // Look up the member and save the login at the same time (one wait
    // instead of two on a slow phone connection). The Firestore rules accept
    // the login only for a real member whose email matches, so a wrong ID or
    // email is refused there too.
    const [dirSnap, givenHash, saved] = await Promise.all([
      getDoc(dirRef),
      normalizedEmail ? emailKey(normalizedEmail) : Promise.resolve(""),
      normalizedEmail ? recordMemberSession(normalizedId, normalizedEmail).then(() => null, (err) => err) : Promise.resolve(new Error("no email"))
    ]);
    if (!dirSnap.exists()) {
      return { valid: false, reason: "not_member" };
    }
    const memberData = dirSnap.data() || {};
    // The directory stores a SHA-256 of the email, never the address itself.
    // The email is always required and must match; the Firestore rules repeat
    // this check for requests and status updates, so it can't be skipped.
    const storedHash = memberData.emailHash || "";
    if (!normalizedEmail || !storedHash || storedHash !== givenHash) {
      return { valid: false, reason: "email_mismatch" };
    }
    if (saved) throw saved;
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
export const memberData = { holderSince: new Map(), bookIds: new Set(), ownerRequests: [], pastOwnerRequests: [], myRequests: [], chats: new Map(), requesterEmails: new Map(), favorites: new Map(), loaded: false };
// Live lists of requests for each of my books (owner_requests: names and
// handoff only), one per book, as the rules allow.
let ownerRequestUnsubs = new Map(); // bookId -> unsubscribe
const ownerRequestsByBook = new Map(); // bookId -> rows
// Chats (My page → Messages): the ones I started about others' books, and
// the ones about each of my books. Only the two members in a chat can read it.
let myChatRows = [];
const myChatDocs = new Map(); // request id -> chat (my own requests' chats)
let myChatUnsubs = new Map(); // request id -> listener
let stampedChatRows = []; // chats I own (stamped ownerKey, a hash of my ID): they stay after a Pass Along moves on
const ownerChatsByBook = new Map(); // bookId -> chats about my book
function refreshChats() {
  memberData.chats = new Map([...stampedChatRows, ...[...ownerChatsByBook.values()].flat(), ...myChatRows].map((c) => [String(c.id), c]));
}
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
    setCurrentMember(dir.exists() ? { id: s.memberId, email: s.email || "", name: dir.data().name || "" } : null);
  } catch (err) {
    console.error("Member session load error:", err?.code, err?.message, err);
    setCurrentMember(null);
  }
}

export function setCurrentMember(member) {
  const changed = (currentMember?.id || "") !== (member?.id || "");
  currentMember = member;
  if (changed) {
    appState.openChatId = ""; // another member's chat never stays open
    appState.chatFilter = "inbox"; // and their list starts on Inbox
    appState.chatSearch = "";
    appState.notifFilter = "all";
    appState.notifSearch = "";
    appState.expandedRequestIds.clear();
    appState.collapsedBookIds.clear();
    stopMemberListeners();
    if (member) startMemberListeners();
  }
  renderMemberNav();
  renderMyPage();
  renderBooks();
}

// Live lists for My page. The rules only allow each query for the member's own ID.
function startMemberListeners() {
  if (!db || !currentMember) return;
  const me = currentMember.id;
  const listen = (q, apply, label, includeMetadataChanges = false) => {
    memberUnsubs.push(
      onSnapshot(
        q,
        { includeMetadataChanges },
        (snap) => {
          const rows = [];
          snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
          apply(rows, snap);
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
  listen(query(dataCol("requests"), where("requesterMemberId", "==", me)), (rows, snap) => {
    memberData.myRequests = rows;
    const committedIds = new Set();
    snap.forEach((d) => {
      if (!d.metadata?.hasPendingWrites) committedIds.add(d.id);
    });
    syncMyChatListeners(committedIds);
    syncHistoryListeners();
    claimHandedToMe();
    // The shelf shows "On waitlist" for books I'm waiting for; their history
    // tells whether that round has ended.
    const waiting = rows.filter((r) => !r.cancelledAt).map((r) => bookById(r.bookId)).filter(Boolean);
    ensureEvents(waiting, renderBooks);
    renderBooks();
  }, "my requests", true);
  // (ownerKey is a hash of the owner's Member ID, so requesters never see it.)
  emailKey(me).then((myKey) => {
    if (currentMember?.id !== me) return; // logged out meanwhile
    listen(query(dataCol("chats"), where("ownerKey", "==", myKey)), (rows) => {
      stampedChatRows = rows;
      refreshChats();
    }, "chats about my books");
    // Requests that were made to me (stamped with my key): they stay on My
    // page after a Pass Along book moves on to its next reader.
    listen(query(dataCol("owner_requests"), where("ownerKey", "==", myKey)), (rows) => {
      memberData.pastOwnerRequests = rows;
    }, "requests made to me");
  });
  listen(query(dataCol("favorites"), where("memberId", "==", me)), (rows) => {
    memberData.favorites = new Map(rows.map((r) => [String(r.bookId), toMillis(r.createdAt) || Date.now()]));
    renderBooks();
  }, "favourites");
}

// The chat about each of my requests (chats/{requestId}), if there is one.
// A chat holds no Member ID, so it's found by the request it belongs to.
function syncMyChatListeners(committedIds) {
  const ids = new Set(memberData.myRequests.map((r) => String(r.id)));
  for (const [id, unsub] of myChatUnsubs) {
    if (ids.has(id)) continue;
    unsub();
    myChatUnsubs.delete(id);
    myChatDocs.delete(id);
  }
  for (const id of ids) {
    // A locally pending request appears before Firestore can authorize its
    // conversation listener. Wait for the server acknowledgement to attach it.
    if (myChatUnsubs.has(id) || !committedIds.has(id)) continue;
    myChatUnsubs.set(
      id,
      onSnapshot(
        doc(db, "artifacts", appId, "public", "data", "chats", id),
        (snap) => {
          if (snap.exists()) myChatDocs.set(id, { id, ...snap.data() });
          else myChatDocs.delete(id);
          myChatRows = [...myChatDocs.values()];
          refreshChats();
          renderMemberNav();
          renderMyPage();
          renderBooks(); // "I've returned it" waits once said
        },
        (err) => console.error("My chat error:", err?.code, err?.message, err)
      )
    );
  }
}

// Book histories, live, for my own books and for the books I'm asking for
// (a request that's open, or a waitlist I'm on): a handover, a return, or
// the owner's first message ("Messaged") shows at once on both sides, and
// My page never guesses from a history that hasn't loaded yet.
const historyUnsubs = new Map(); // bookId -> unsubscribe
export function syncHistoryListeners() {
  if (!db || !currentMember) return;
  const want = new Set(memberData.bookIds);
  for (const r of myBorrowing()) {
    const book = bookById(r.bookId);
    if (book && (book.status !== "Available" || r.type === "Waitlist")) want.add(String(r.bookId));
  }
  for (const [bookId, unsub] of historyUnsubs) {
    if (want.has(bookId)) continue;
    unsub();
    historyUnsubs.delete(bookId);
    // No longer live: kept on show, and read again the next time it's needed.
    endLiveEvents(bookId, true);
  }
  for (const bookId of want) {
    if (historyUnsubs.has(bookId)) continue;
    let active = true; // nothing from this listener once it's stopped
    historyUnsubs.set(bookId, () => {}); // taken, even if the first snapshot comes back at once
    const unsub = onSnapshot(
      collection(db, "artifacts", appId, "public", "data", "books", bookId, "events"),
      (snap) => {
        const events = [];
        snap.forEach((d) => {
          const e = d.data();
          events.push({ type: e.type, at: toMillis(e.at) });
        });
        if (!active) return;
        setLiveEvents(bookId, events);
        renderMemberNav();
        renderMyPage();
        renderBooks();
        claimHandedToMe();
      },
      (err) => {
        console.error("My page history error:", err?.code, err?.message, err);
        // Not live any more: read it the usual way, and watch again on the next change.
        if (!active) return;
        active = false;
        historyUnsubs.delete(bookId);
        endLiveEvents(bookId, false);
      }
    );
    if (historyUnsubs.has(bookId)) historyUnsubs.set(bookId, () => {
      active = false;
      unsub();
    });
    else {
      // Stopped meanwhile (the first snapshot changed what's wanted).
      active = false;
      unsub();
    }
  }
}

// Was this request made to me? I hold the book, and for a Pass Along book
// it came after the book reached me (earlier ones went to an earlier holder).
export function heldForRequest(r) {
  const bookId = String(r.bookId);
  if (!memberData.bookIds.has(bookId)) return false;
  if (bookById(bookId)?.tier !== "pass-along") return true;
  const since = memberData.holderSince.get(bookId);
  return since != null && (toMillisOrNull(r.requestedAt) ?? -1) >= since;
}

// Stamp the requests made to me with my key (a hash of my Member ID), so
// they stay mine after the book changes hands. Once per request per visit.
const stampAttempts = new Set();
function stampOwnerRequests(rows) {
  const memberId = currentMember?.id;
  if (!memberId) return;
  const ids = rows.filter((r) => !r.ownerKey && !stampAttempts.has(String(r.id)) && heldForRequest(r)).map((r) => String(r.id));
  if (!ids.length) return;
  ids.forEach((id) => stampAttempts.add(id));
  // One write for all of them, so the list redraws once.
  emailKey(memberId)
    .then((ownerKey) => {
      if (currentMember?.id !== memberId) return;
      const batch = writeBatch(db);
      for (const id of ids) batch.update(doc(db, "artifacts", appId, "public", "data", "owner_requests", id), { ownerKey });
      return batch.commit();
    })
    .catch((err) => console.error("Request owner stamp error:", err?.code));
}

// Requests for my books: one live list per book I own or hold. Check-ins
// on my books come from each book's public history.
function syncOwnerRequestListeners() {
  for (const [bookId, unsub] of ownerRequestUnsubs) {
    if (memberData.bookIds.has(bookId)) continue;
    unsub();
    ownerRequestUnsubs.delete(bookId);
    ownerRequestsByBook.delete(bookId);
    ownerChatsByBook.delete(bookId);
    refreshChats();
  }
  for (const bookId of memberData.bookIds) {
    if (ownerRequestUnsubs.has(bookId)) continue;
    const chats = new Map();
    const chatUnsubs = new Map();
    const updateChats = () => {
      ownerChatsByBook.set(bookId, [...chats.values()]);
      refreshChats();
    };
    const syncChats = (rows) => {
      const isPassAlong = bookById(bookId)?.tier === "pass-along";
      const since = memberData.holderSince.get(bookId);
      const ids = new Set(rows
        .filter((row) => !isPassAlong || (since != null && (toMillisOrNull(row.requestedAt) ?? -1) >= since))
        .map((row) => String(row.id)));
      for (const [id, unsub] of chatUnsubs) {
        if (ids.has(id)) continue;
        unsub();
        chatUnsubs.delete(id);
        chats.delete(id);
      }

      const memberId = currentMember.id;
      for (const id of ids) {
        if (chatUnsubs.has(id)) continue;
        const ref = doc(db, "artifacts", appId, "public", "data", "chats", id);
        chatUnsubs.set(id, onSnapshot(ref, (snap) => {
          const chat = snap.exists() ? { id, ...snap.data() } : null;
          if (chat) chats.set(id, chat);
          else chats.delete(id);
          updateChats();
          if (chat && !chat.ownerKey && !memberData.myRequests.some((r) => String(r.id) === id)) {
            emailKey(memberId)
              .then((ownerKey) => {
                if (currentMember?.id === memberId && memberData.bookIds.has(bookId)) {
                  return setDoc(ref, { ownerKey }, { merge: true });
                }
              })
              .catch((err) => console.error("Chat owner stamp error:", err?.code));
          }
          renderMemberNav();
          renderMyPage();
        }, (err) => {
          chats.delete(id);
          updateChats();
          renderMemberNav();
          renderMyPage();
          if (err?.code !== "permission-denied") console.error("My page chat error:", err?.code);
        }));
      }
      updateChats();
    };
    const unsubRequests = onSnapshot(
      query(dataCol("owner_requests"), where("bookId", "==", bookId)),
      (snap) => {
        const rows = [];
        snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
        ownerRequestsByBook.set(bookId, rows);
        memberData.ownerRequests = [...ownerRequestsByBook.values()].flat();
        stampOwnerRequests(rows);
        syncChats(rows);
        loadRequesterEmails();
        renderMemberNav();
        renderMyPage();
      },
      (err) => console.error("My page requests error:", err?.code, err?.message, err)
    );
    ownerRequestUnsubs.set(bookId, () => {
      unsubRequests();
      chatUnsubs.forEach((unsub) => unsub());
    });
  }
  memberData.ownerRequests = [...ownerRequestsByBook.values()].flat();
}

// The email of the member whose request is live on each of my Requested
// books (the rules let me read only that one), for the handoff record.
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


// My books, from my private owner records. A Pass Along book I handed over
// (handoverRequestId) is no longer mine, even before its reader's page claims
// it; a Lend book I handed over still is (the record only says who has it).
// holderSince identifies when a Pass Along book became mine. Older records
// use the last contact update as their ownership time.
let contactRows = [];
export function refreshOwnedBooks() {
  const owned = contactRows.filter((r) => !(r.handoverRequestId && bookById(r.id)?.tier === "pass-along"));
  const ids = new Set(owned.map((r) => String(r.id)));
  memberData.holderSince = new Map(owned.map((r) => [String(r.id), toMillisOrNull(r.holderSince ?? r.updatedAt)]));
  const changed = ids.size !== memberData.bookIds.size || [...ids].some((id) => !memberData.bookIds.has(id));
  memberData.bookIds = ids;
  if (changed) {
    syncOwnerRequestListeners();
    renderBooks();
  }
  syncHistoryListeners();
}

export function requesterEmail(req) {
  return (req && memberData.requesterEmails.get(req.id)) || "";
}

function stopMemberListeners() {
  memberUnsubs.forEach((fn) => fn());
  historyUnsubs.forEach((fn) => fn());
  for (const bookId of historyUnsubs.keys()) endLiveEvents(bookId, false);
  historyUnsubs.clear();
  memberUnsubs = [];
  ownerRequestUnsubs.forEach((fn) => fn());
  ownerRequestUnsubs = new Map();
  ownerRequestsByBook.clear();
  ownerChatsByBook.clear();
  myChatRows = [];
  myChatDocs.clear();
  myChatUnsubs.forEach((fn) => fn());
  myChatUnsubs = new Map();
  stampedChatRows = [];
  memberData.chats = new Map();
  memberData.bookIds = new Set();
  memberData.holderSince = new Map();
  contactRows = [];
  memberData.ownerRequests = [];
  memberData.pastOwnerRequests = [];
  stampAttempts.clear();
  memberData.myRequests = [];
  memberData.requesterEmails = new Map();
  memberData.favorites = new Map();
  memberData.loaded = false;
}
