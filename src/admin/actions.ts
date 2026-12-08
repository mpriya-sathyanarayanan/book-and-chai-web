// @ts-nocheck  -- moved from src/admin.ts; add types gradually
// Admin page: edit, delete and undo for every tab.
import { collection, doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, writeBatch, serverTimestamp } from "firebase/firestore";
import { emailKey } from "../emailKey";
import { db, APP_ID, ADMIN_EMAIL, store, showToast, esc, ref, fieldsOf } from "./context";
import { fixBookStatus } from "./reports";

document.getElementById("table-body").addEventListener("change", async (e) => {
  const select = e.target.closest(".book-status-select");
  if (!select) return;
  const bookId = select.dataset.bookId;
  const newStatus = select.value;
  try {
    const ref = doc(db, "artifacts", APP_ID, "public", "data", "books", bookId);
    await updateDoc(ref, { status: newStatus });
    showToast(`Book status updated to ${newStatus}`);
  } catch (err) {
    showToast(`Failed to update status: ${err.message}`);
  }
});

document.getElementById("table-body").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-delete-member]");
  if (!btn) return;
  const memberId = btn.dataset.deleteMember;
  const member = store.members.find((m) => String(m.id) === String(memberId));
  const label = member?.name ? `${member.name} (${memberId})` : memberId;
  const ownedBooks = store.books.filter((b) => b.ownerMemberId === memberId);
  const booksNote = ownedBooks.length
    ? `\n\nThey own ${ownedBooks.length} book${ownedBooks.length > 1 ? "s" : ""} on the shelf: ${ownedBooks.map((b) => `"${b.title}"`).join(", ")}.`
    : "";
  if (!confirm(`Delete member ${label} permanently? Their member ID will stop working for listing or requesting books.${booksNote}`)) return;
  // Without an active owner, nobody can update these books from the site.
  const removeBooks = ownedBooks.length > 0 && confirm(
    `Also remove ${label}'s ${ownedBooks.length} book${ownedBooks.length > 1 ? "s" : ""} from the shelf?\n\n` +
    `OK = remove them (logged in Deleted Books).\n` +
    `Cancel = keep them; they'll be marked "Owner removed" in the Books tab so you can update or delete them later.`
  );
  try {
    const nowTs = Date.now();
    await setDoc(doc(db, "artifacts", APP_ID, "public", "data", "deletions", `${nowTs}_${memberId}`), {
      kind: "member",
      snapshot: { member: fieldsOf(member) },
      memberId,
      name: member?.name || "",
      email: member?.email || "",
      city: member?.city || "",
      joinedAt: member?.createdAt || null,
      deletedVia: "Admin Dashboard",
      deletedBy: ADMIN_EMAIL,
      deletedAt: nowTs
    });
    await deleteDoc(doc(db, "artifacts", APP_ID, "public", "data", "member_directory", memberId));
    await deleteDoc(doc(db, "artifacts", APP_ID, "public", "data", "members", memberId));
    if (member?.email) {
      // Free the email so this person can join again later.
      await deleteDoc(doc(db, "artifacts", APP_ID, "public", "data", "member_emails", await emailKey(member.email)));
    }
    let removed = 0;
    if (removeBooks) {
      for (const b of ownedBooks) {
        try {
          await deleteBookWithLog(b, `Owner ${memberId} deleted`);
          removed++;
        } catch (err) {
          console.error("Book removal error for", b.id, err);
        }
      }
    }
    showToast(
      `Member ${memberId} deleted.` +
      (removeBooks ? ` Removed ${removed} of ${ownedBooks.length} book${ownedBooks.length > 1 ? "s" : ""}.` : "") +
      (!removeBooks && ownedBooks.length ? ` Their books are marked "Owner removed" in the Books tab.` : "")
    );
  } catch (err) {
    showToast(`Failed to delete member: ${err.message}`);
  }
});

// Remove a book from the shelf and record it in Deleted Books.
export async function deleteBookWithLog(bookObj, via = "Admin Dashboard") {
  const bookId = String(bookObj.id);
  const nowTs = Date.now();
  // A full copy for Undo: the book, its private owner record, its history.
  let events = [];
  try {
    const snap = await getDocs(collection(db, "artifacts", APP_ID, "public", "data", "books", bookId, "events"));
    events = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (err) {
    console.error("Book history read error for", bookId, err);
  }
  const snapshot = {
    book: fieldsOf(store.shelfBooks.find((b) => String(b.id) === bookId)) || null,
    contacts: fieldsOf(store.bookContacts.find((c) => String(c.id) === bookId)) || null,
    events
  };
  await setDoc(doc(db, "artifacts", APP_ID, "public", "data", "deletions", `${nowTs}_${bookId}`), {
    snapshot,
    bookId,
    title: bookObj.title || "Unknown Title",
    author: bookObj.author || "",
    tier: bookObj.tier || "",
    owner: bookObj.owner || "",
    ownerEmail: bookObj.ownerEmail || "",
    ownerMemberId: bookObj.ownerMemberId || "",
    lastStatus: bookObj.status || "",
    deletedVia: via,
    deletedBy: ADMIN_EMAIL,
    deletedAt: nowTs
  });
  await deleteDoc(doc(db, "artifacts", APP_ID, "public", "data", "books", bookId));
  try {
    await deleteDoc(doc(db, "artifacts", APP_ID, "public", "data", "book_contacts", bookId));
  } catch (err) {
    console.error("book_contacts delete error for", bookId, err);
  }
  // The book's progress history (books/{id}/events).
  try {
    const events = await getDocs(collection(db, "artifacts", APP_ID, "public", "data", "books", bookId, "events"));
    await Promise.all(events.docs.map((d) => deleteDoc(d.ref)));
  } catch (err) {
    console.error("Book history delete error for", bookId, err);
  }
}

document.getElementById("table-body").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-delete-book]");
  if (!btn) return;
  const bookObj = store.books.find((b) => String(b.id) === String(btn.dataset.deleteBook));
  if (!bookObj) return;
  if (!confirm("Delete this book from the public shelf permanently? A deletion audit entry will be recorded.")) return;
  try {
    await deleteBookWithLog(bookObj);
    showToast("Book deleted and logged in Deleted Books.");
  } catch (err) {
    showToast(`Failed to delete book: ${err.message}`);
  }
});

// ---------- Edit, delete and undo (all tabs) ----------
export const EDIT_FIELDS = {
  member: { title: "Edit member", fields: [
    ["name", "Name"], ["email", "Email"], ["phone", "Phone"], ["city", "City"],
    ["vouch", "Vouched by", "textarea"], ["bookIdea", "Book idea", "textarea"]] },
  book: { title: "Edit book", fields: [
    ["title", "Title"], ["author", "Author"],
    ["tier", "Tier", "select", [["pass-along", "Pass Along"], ["lend", "Lend · 30 days"]]],
    ["city", "City"], ["owner", "Owner name (on the shelf)"], ["note", "Note", "textarea"]] },
  request: { title: "Edit request", fields: [
    ["requesterName", "Requester name"], ["handoff", "Handoff"], ["station", "Station / city"]] },
  confirmation: { title: "Edit status update", fields: [
    ["followUpNote", "Organizer note", "textarea"], ["followUpResolved", "Follow-up resolved", "checkbox"]] }
};
export const recordFor = (kind, id) => {
  const list = { member: store.members, book: store.shelfBooks, request: store.requests, confirmation: store.confirmations }[kind] || [];
  return list.find((x) => String(x.id) === String(id)) || null;
};
export let editing = null; // { kind, id }

export function openEdit(kind, id) {
  const spec = EDIT_FIELDS[kind];
  const rec = recordFor(kind, id);
  if (!spec || !rec) return;
  editing = { kind, id: String(id) };
  document.getElementById("admin-edit-title").textContent = spec.title;
  document.getElementById("admin-edit-error").textContent = "";
  document.getElementById("admin-edit-fields").innerHTML = spec.fields.map(([key, label, type, options]) => {
    const v = rec[key];
    const name = `name="${key}" id="edit-${key}"`;
    const input =
      type === "textarea" ? `<textarea ${name} rows="3" class="w-full px-3 py-2 rounded-lg border border-[#e4e6ee] text-xs">${esc(v ?? "")}</textarea>`
      : type === "select" ? `<select ${name} class="w-full px-3 py-2 rounded-lg border border-[#e4e6ee] text-xs">${options.map(([val, txt]) => `<option value="${val}"${v === val ? " selected" : ""}>${txt}</option>`).join("")}</select>`
      : type === "checkbox" ? `<input type="checkbox" ${name}${v ? " checked" : ""} />`
      : `<input type="text" ${name} value="${esc(v ?? "")}" class="w-full px-3 py-2 rounded-lg border border-[#e4e6ee] text-xs" />`;
    return type === "checkbox"
      ? `<label class="flex items-center gap-2 text-xs mt-3">${input} ${esc(label)}</label>`
      : `<label class="block text-[11px] font-semibold text-[#5f6577] mt-3" for="edit-${key}">${esc(label)}</label>${input}`;
  }).join("");
  const dlg = document.getElementById("admin-edit-dialog");
  if (dlg.showModal) dlg.showModal();
  else dlg.setAttribute("open", "");
}
export function closeEdit() {
  const dlg = document.getElementById("admin-edit-dialog");
  if (dlg.close) dlg.close();
  else dlg.removeAttribute("open");
  editing = null;
}

export async function saveEdit() {
  if (!editing) return;
  const { kind, id } = editing;
  const rec = recordFor(kind, id);
  const form = document.getElementById("admin-edit-form");
  const val = (key) => {
    const el = form.querySelector(`[name="${key}"]`);
    return el?.type === "checkbox" ? el.checked : String(el?.value ?? "").trim();
  };
  const changes = {};
  for (const [key] of EDIT_FIELDS[kind].fields) {
    const v = val(key);
    if (v !== (typeof v === "boolean" ? Boolean(rec[key]) : String(rec[key] ?? ""))) changes[key] = v;
  }
  if (!Object.keys(changes).length) return closeEdit();
  const batch = writeBatch(db);
  if (kind === "member") {
    if (changes.email !== undefined && !changes.email.includes("@")) throw new Error("That email doesn't look right.");
    batch.update(ref("members", id), changes);
    const dirChanges = {};
    if (changes.name) dirChanges.name = changes.name;
    if (changes.email !== undefined) {
      // A new email: its lookup record, refused if another member has it.
      const newKey = await emailKey(changes.email);
      const oldKey = rec.email ? await emailKey(rec.email) : "";
      if (newKey !== oldKey) {
        if ((await getDoc(ref("member_emails", newKey))).exists()) throw new Error("Another member already uses that email.");
        batch.set(ref("member_emails", newKey), { createdAt: Date.now() });
        if (oldKey) batch.delete(ref("member_emails", oldKey));
      }
      dirChanges.emailHash = newKey;
    }
    if (Object.keys(dirChanges).length) batch.update(ref("member_directory", rec.memberId || id), dirChanges);
    // Their books: the name on the shelf and the email alerts go to.
    for (const b of store.books.filter((x) => x.ownerMemberId === (rec.memberId || id))) {
      if (changes.name) batch.update(ref("books", String(b.id)), { owner: changes.name });
      if (changes.email !== undefined) batch.update(ref("book_contacts", String(b.id)), { ownerEmail: changes.email.toLowerCase() });
    }
  } else if (kind === "book") {
    batch.update(ref("books", id), changes);
  } else if (kind === "request") {
    batch.update(ref("requests", id), changes);
    if (store.requests.some((r) => r.id === id)) batch.set(ref("owner_requests", id), changes, { merge: true });
  } else if (kind === "confirmation") {
    if (changes.followUpResolved === true) Object.assign(changes, { resolvedAt: Date.now(), resolvedBy: ADMIN_EMAIL });
    batch.update(ref("confirmations", id), changes);
  }
  await batch.commit();
  closeEdit();
  showToast(kind === "member" && changes.email !== undefined ? "Saved. They log in with the new email from now on." : "Saved.");
}

// Delete a request (with the owner's copy, the stored email and the
// member's waitlist mark, so they can join again). If it was the book's
// live request, offer to put the book back to Available.
export async function deleteRequest(id) {
  const r = store.requests.find((x) => x.id === id);
  if (!r || !confirm(`Delete ${r.requesterName || "this member"}'s ${r.type === "Waitlist" ? "waitlist entry" : "request"} for "${r.bookTitle}"? This can't be undone.`)) return;
  const book = store.shelfBooks.find((b) => String(b.id) === String(r.bookId));
  const live = r.type !== "Waitlist" && !r.cancelledAt && book?.status === "Requested" &&
    store.requests.filter((x) => String(x.bookId) === String(r.bookId) && x.type !== "Waitlist" && !x.cancelledAt)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0]?.id === id;
  const batch = writeBatch(db);
  batch.delete(ref("requests", id));
  batch.delete(ref("owner_requests", id));
  batch.delete(ref("request_contacts", id));
  if (r.type === "Waitlist" && r.requesterMemberId) {
    const markRef = ref("waitlist_marks", `${r.bookId}_${r.requesterMemberId}`);
    const mark = await getDoc(markRef);
    if (mark.exists() && mark.data().requestId === id) batch.delete(markRef);
  }
  await batch.commit();
  if (live && confirm(`"${r.bookTitle}" is still marked Requested. Put it back to Available?`)) await fixBookStatus(r.bookId, "Available");
  showToast("Request deleted.");
}

// Delete a status update (with its conversation, the owner's note and
// the member's open-message mark, so they can send another).
export async function deleteConfirmation(id) {
  const c = store.confirmations.find((x) => x.id === id);
  if (!c || !confirm(`Delete this status update for "${c.bookTitle}"${c.actionType === "checkin_flag" ? " and its messages" : ""}? This can't be undone.`)) return;
  const batch = writeBatch(db);
  for (const col of ["confirmations", "checkin_notes", "my_reports", "reports"]) batch.delete(ref(col, id));
  if (c.memberId) {
    const markRef = ref("report_marks", `${c.bookId}_${c.memberId}`);
    const mark = await getDoc(markRef);
    if (mark.exists() && mark.data().reportId === id) batch.delete(markRef);
  }
  await batch.commit();
  showToast("Status update deleted.");
}

// Undo a deleted book: put the book, its owner record and its history
// back (older entries without a copy: rebuilt from what they saved).
export async function undoDeletedBook(delId) {
  const d = store.deletions.find((x) => x.id === delId);
  if (!d) return;
  const bookId = String(d.bookId);
  if ((await getDoc(ref("books", bookId))).exists()) throw new Error("That book is on the shelf again; nothing to restore.");
  const snap = d.snapshot || {};
  const batch = writeBatch(db);
  batch.set(ref("books", bookId), snap.book || {
    id: bookId, title: d.title || "", author: d.author || "", tier: d.tier || "lend", owner: d.owner || "",
    city: d.city || "", genre: d.genre || "", note: d.note || "", status: "Available",
    createdAt: d.createdAt || d.deletedAt || Date.now(), lastEvent: "listed", lastEventAt: serverTimestamp()
  });
  const contacts = snap.contacts || (d.ownerMemberId ? { ownerMemberId: d.ownerMemberId, ownerEmail: d.ownerEmail || "", updatedAt: Date.now() } : null);
  if (contacts) batch.set(ref("book_contacts", bookId), contacts);
  const events = snap.events?.length ? snap.events : [{ id: `${Date.now()}_restored`, type: "listed", at: serverTimestamp() }];
  for (const e of events) batch.set(ref("books", bookId, "events", String(e.id)), { type: e.type, at: e.at });
  batch.update(ref("deletions", delId), { restoredAt: Date.now(), restoredBy: ADMIN_EMAIL });
  await batch.commit();
  showToast(`"${d.title}" is back on the shelf.`);
}

// Undo a deleted member: their record, their Member ID and their email
// reservation come back. Refused if the ID or the email is in use again.
export async function undoDeletedMember(delId) {
  const d = store.deletions.find((x) => x.id === delId);
  if (!d) return;
  const memberId = String(d.memberId);
  if ((await getDoc(ref("member_directory", memberId))).exists() || (await getDoc(ref("members", memberId))).exists()) {
    throw new Error(`Member ID ${memberId} is in use again; nothing to restore.`);
  }
  const member = d.snapshot?.member || {
    memberId, name: d.name || "", email: d.email || "", city: d.city || "", phone: "", vouch: "", bookIdea: "",
    createdAt: d.joinedAt || d.deletedAt || Date.now()
  };
  const key = member.email ? await emailKey(member.email) : "";
  if (key && (await getDoc(ref("member_emails", key))).exists()) {
    throw new Error(`${member.email} belongs to another member now; nothing restored.`);
  }
  const batch = writeBatch(db);
  batch.set(ref("members", memberId), member);
  batch.set(ref("member_directory", memberId), { memberId, name: member.name || "", emailHash: key, createdAt: member.createdAt || Date.now() });
  if (key) batch.set(ref("member_emails", key), { createdAt: Date.now() });
  batch.update(ref("deletions", delId), { restoredAt: Date.now(), restoredBy: ADMIN_EMAIL });
  await batch.commit();
  showToast(`${member.name || memberId} is a member again (${memberId}). Their removed books can be restored from Deleted Books.`);
}

document.getElementById("table-body").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-edit],[data-delete-request],[data-delete-confirmation],[data-undo-book],[data-undo-member]");
  if (!btn) return;
  if (btn.dataset.edit) return openEdit(btn.dataset.edit, btn.dataset.id);
  btn.disabled = true;
  try {
    if (btn.dataset.deleteRequest) await deleteRequest(btn.dataset.deleteRequest);
    else if (btn.dataset.deleteConfirmation) await deleteConfirmation(btn.dataset.deleteConfirmation);
    else if (btn.dataset.undoBook) await undoDeletedBook(btn.dataset.undoBook);
    else if (btn.dataset.undoMember) await undoDeletedMember(btn.dataset.undoMember);
  } catch (err) {
    showToast(`Failed: ${err.message}`);
  }
  btn.disabled = false;
});
document.getElementById("admin-edit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (e.submitter?.value === "cancel") return closeEdit();
  try {
    await saveEdit();
  } catch (err) {
    document.getElementById("admin-edit-error").textContent = err.message;
  }
});
