// @ts-nocheck  -- moved from src/admin.ts; add types gradually
// Admin page: once-per-visit repairs of older records (run by listeners.ts).
import { collection, doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, deleteField } from "firebase/firestore";
import { emailKey } from "../emailKey";
import { db, APP_ID, store, showToast } from "./context";

// Keep the lookup records in step with the members list, once per visit:
// - member_directory: what the site checks Member IDs against. If an active
//   member is missing here, their ID is rejected as "not found".
// - member_emails: stops the same email joining twice.
export let memberRecordsSynced = false;
export async function backfillMemberEmails(members) {
  if (memberRecordsSynced) return;
  memberRecordsSynced = true;
  let repaired = 0;
  let hashed = 0;
  for (const m of members) {
    const memberId = m.memberId || m.id;
    try {
      const dirRef = doc(db, "artifacts", APP_ID, "public", "data", "member_directory", memberId);
      const dirSnap = await getDoc(dirRef);
      // Missing entries are rebuilt; entries still holding a plain email are
      // rewritten to store only its hash (the directory is publicly readable).
      if (!dirSnap.exists() || "email" in (dirSnap.data() || {})) {
        await setDoc(dirRef, {
          memberId,
          emailHash: m.email ? await emailKey(m.email) : "",
          name: m.name || "",
          createdAt: m.createdAt || Date.now()
        });
        if (!dirSnap.exists()) repaired++;
        else hashed++;
      }
    } catch (err) {
      console.error("member_directory repair error for", memberId, err);
    }
    if (!m.email) continue;
    try {
      const ref = doc(db, "artifacts", APP_ID, "public", "data", "member_emails", await emailKey(m.email));
      await setDoc(ref, { createdAt: m.createdAt || Date.now() });
    } catch (err) {
      console.error("member_emails backfill error for", memberId, err);
    }
  }
  // Release email reservations that no active member owns (e.g. members
  // deleted before emails were freed on delete, or a join that reserved the
  // email but failed to save). Fresh reservations are skipped so a join in
  // progress isn't interrupted.
  let released = 0;
  try {
    const activeKeys = new Set(
      await Promise.all(members.filter((m) => m.email).map((m) => emailKey(m.email)))
    );
    const tenMinutesAgo = Date.now() - 10 * 60 * 1000;
    const snap = await getDocs(collection(db, "artifacts", APP_ID, "public", "data", "member_emails"));
    for (const d of snap.docs) {
      const createdAt = Number(d.data().createdAt || 0);
      if (!activeKeys.has(d.id) && createdAt < tenMinutesAgo) {
        await deleteDoc(d.ref);
        released++;
      }
    }
  } catch (err) {
    console.error("member_emails cleanup error:", err);
  }

  const notes = [];
  if (repaired) notes.push(`restored ${repaired} member ID${repaired > 1 ? "s" : ""}`);
  if (hashed) notes.push(`hid ${hashed} email${hashed > 1 ? "s" : ""} in the public member directory`);
  if (released) notes.push(`freed ${released} unused email${released > 1 ? "s" : ""} so they can join again`);
  if (notes.length) showToast(`Housekeeping: ${notes.join(" and ")}.`);
}

// Owner emails, owner Member IDs and borrower emails used to be stored on
// the public books. Owner details now live in the private book_contacts
// collection (borrower emails only in status updates). Once per visit, move
// any old values there and delete them from the public books.
export let ownerDetailsMoved = false;
export async function moveOwnerDetailsToPrivate(books) {
  if (ownerDetailsMoved) return;
  ownerDetailsMoved = true;
  let moved = 0;
  for (const b of books) {
    if (!("ownerEmail" in b) && !("ownerMemberId" in b) && !("borrowerEmail" in b)) continue;
    const bookId = String(b.id);
    try {
      const contactsRef = doc(db, "artifacts", APP_ID, "public", "data", "book_contacts", bookId);
      const existing = await getDoc(contactsRef);
      if (!existing.exists() && (b.ownerEmail || b.ownerMemberId)) {
        await setDoc(contactsRef, {
          ownerMemberId: String(b.ownerMemberId || "").trim().toUpperCase(),
          ownerEmail: String(b.ownerEmail || "").trim().toLowerCase(),
          updatedAt: Date.now()
        });
      }
      await updateDoc(doc(db, "artifacts", APP_ID, "public", "data", "books", bookId), {
        ownerEmail: deleteField(),
        ownerMemberId: deleteField(),
        borrowerEmail: deleteField()
      });
      moved++;
    } catch (err) {
      console.error("Owner details move error for", bookId, err);
    }
  }
  if (moved) showToast(`Housekeeping: moved owner details of ${moved} book${moved > 1 ? "s" : ""} off the public shelf.`);
}

// Requests used to carry the owner's email and Member ID, and owners read
// the whole request (with the requester's email and Member ID). Now each
// request has an owner's view (owner_requests: name and handoff only) and,
// for a Request, the requester's email in request_contacts, which the
// owner can read only while that request is live. Once per visit, give
// older requests these records and take the owner's details off them;
// also take owner Member IDs off older status updates.
export const loadedCols = new Set();
export let requestsSplit = false;
export async function splitOldRequests() {
  if (requestsSplit || !loadedCols.has("requests") || !loadedCols.has("confirmations")) return;
  requestsSplit = true;
  const base = ["artifacts", APP_ID, "public", "data"];
  let split = 0;
  for (const r of store.requests) {
    if (!("ownerEmail" in r) && !("ownerMemberId" in r)) continue;
    try {
      const view = {
        bookId: String(r.bookId || ""),
        bookTitle: r.bookTitle || "",
        type: r.type || "Request",
        requesterName: r.requesterName || "",
        handoff: r.handoff || "",
        station: r.station || "",
        createdAt: r.createdAt || 0
      };
      if (r.requestedAt) view.requestedAt = r.requestedAt;
      await setDoc(doc(db, ...base, "owner_requests", r.id), view);
      if (view.type === "Request" && r.requestedAt && r.requesterContact) {
        await setDoc(doc(db, ...base, "request_contacts", r.id), {
          bookId: view.bookId,
          requesterContact: r.requesterContact,
          requestedAt: r.requestedAt
        });
      }
      await updateDoc(doc(db, ...base, "requests", r.id), { ownerEmail: deleteField(), ownerMemberId: deleteField() });
      split++;
    } catch (err) {
      console.error("Request split error for", r.id, err);
    }
  }
  let unlinked = 0;
  for (const c of store.confirmations) {
    if (!("ownerMemberId" in c)) continue;
    try {
      // Older status reports: the owner now reads them from checkin_notes.
      if (c.actionType === "checkin_flag") {
        const note = c.followUpNote && c.followUpNote !== "Admin needs to follow up" ? c.followUpNote : "";
        await setDoc(doc(db, ...base, "checkin_notes", c.id), {
          bookId: String(c.bookId || ""),
          note: String(note).slice(0, 500),
          at: new Date(Number(c.confirmedAt) || Date.now())
        });
      }
      await updateDoc(doc(db, ...base, "confirmations", c.id), { ownerMemberId: deleteField() });
      unlinked++;
    } catch (err) {
      console.error("Status update cleanup error for", c.id, err);
    }
  }
  const notes = [];
  if (split) notes.push(`made ${split} older request${split > 1 ? "s" : ""} private`);
  if (unlinked) notes.push(`took owner IDs off ${unlinked} status update${unlinked > 1 ? "s" : ""}`);
  if (notes.length) showToast(`Housekeeping: ${notes.join(" and ")}.`);
}
