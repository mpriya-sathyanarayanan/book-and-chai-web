// @ts-nocheck  -- migrated from the single-file admin page; add types gradually
import "./admin.css";
import { emailKey } from "./emailKey";
import { adminDbEnv, firebaseConfigFor, switchAdminDb } from "./environments";
import { setupEmailSwitches } from "./adminEmailSwitches";
import { EMAIL_OFF_NOTE, EMAIL_SWITCHES_DOC, defaultSwitch } from "./emailSwitchList";
import { findDuplicate } from "./bookMatch";
import { REPORTS, reportMs, reportProgress } from "./reportThread";
    import { initializeApp } from "firebase/app";
    import {
      getAuth,
      GoogleAuthProvider,
      signInWithPopup,
      signOut,
      onAuthStateChanged
    } from "firebase/auth";
    import {
      getFirestore,
      collection,
      doc,
      setDoc,
      getDoc,
      getDocs,
      updateDoc,
      deleteDoc,
      deleteField,
      onSnapshot,
      writeBatch,
      serverTimestamp,
      arrayUnion
    } from "firebase/firestore";

    const ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL || "").toLowerCase();
    const APP_ID = import.meta.env.VITE_APP_ID || "book-and-chai-japan";

    // Test / Production toggle in the header: shows which database this page
    // uses; clicking the other one opens that site's admin page.
    const DB_ENV = adminDbEnv();
    const firebaseConfig = firebaseConfigFor(DB_ENV);
    document.documentElement.dataset.dbEnv = DB_ENV;
    document.querySelectorAll("[data-db-env]").forEach((btn) => {
      const on = btn.dataset.dbEnv === DB_ENV;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", String(on));
      btn.addEventListener("click", () => {
        if (on) return;
        switchAdminDb(btn.dataset.dbEnv);
      });
    });

    // Named app = separate sign-in storage. Without this, the admin page and the
    // member site share one sign-in per browser, and signing out a non-admin here
    // also signs out the member site's anonymous visitor in other tabs.
    const app = initializeApp(firebaseConfig, "admin-" + DB_ENV);
    const auth = getAuth(app);
    const db = getFirestore(app);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });

    let activeTab = "members";
    let unsubscribers = [];
    const store = {
      members: [],
      books: [],
      shelfBooks: [],
      bookContacts: [],
      requests: [],
      confirmations: [],
      reports: [],
      deletions: []
    };

    function showToast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.classList.remove("hidden");
      setTimeout(() => el.classList.add("hidden"), 3200);
    }

    function fmtDate(ts) {
      if (!ts) return "—";
      // Firestore server times (Timestamp) or plain milliseconds.
      const d = new Date(typeof ts?.toMillis === "function" ? ts.toMillis() : Number(ts));
      if (Number.isNaN(d.getTime())) return "—";
      return d.toLocaleString("en-JP", {
        year: "numeric",
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      });
    }

    function esc(val) {
      return String(val ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function emailStatusBadge(sentFlag, errText) {
      let emailBadge = "";
      if (sentFlag === false && errText === EMAIL_OFF_NOTE) {
        emailBadge = `<span title="${esc(errText)}" class="badge-off inline-block px-2 py-0.5 rounded-full text-[10px] font-medium">Email off</span>`;
      } else if (sentFlag === true) {
        emailBadge = `<span class="badge-sent inline-block px-2 py-0.5 rounded-full text-[10px] font-medium">EmailJS Sent ✓</span>`;
      } else if (sentFlag === false) {
        const titleAttr = errText ? ` title="${esc(errText)}"` : "";
        emailBadge = `<span${titleAttr} class="badge-failed inline-block px-2 py-0.5 rounded-full text-[10px] font-medium">EmailJS Failed</span>`;
        if (errText) {
          emailBadge += `<div class="text-[10px] text-[#b4532f] mt-0.5 max-w-[180px] truncate" title="${esc(errText)}">${esc(errText)}</div>`;
        }
      } else {
        emailBadge = `<span class="badge-unknown inline-block px-2 py-0.5 rounded-full text-[10px] font-medium">Pre-log entry</span>`;
      }

      return emailBadge;
    }

    // Keep the lookup records in step with the members list, once per visit:
    // - member_directory: what the site checks Member IDs against. If an active
    //   member is missing here, their ID is rejected as "not found".
    // - member_emails: stops the same email joining twice.
    let memberRecordsSynced = false;
    async function backfillMemberEmails(members) {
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
    let ownerDetailsMoved = false;
    async function moveOwnerDetailsToPrivate(books) {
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
    const loadedCols = new Set();
    let requestsSplit = false;
    async function splitOldRequests() {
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

    // The Books tab shows each public book with its private owner details.
    function mergeBookContacts() {
      const byId = new Map(store.bookContacts.map((c) => [String(c.id), c]));
      store.books = store.shelfBooks.map((b) => {
        const c = byId.get(String(b.id));
        return c ? { ...b, ownerEmail: c.ownerEmail, ownerMemberId: c.ownerMemberId, handoverRequestId: c.handoverRequestId || "" } : b;
      });
    }

    // Latest borrower email for a book, from the admin-only status updates.
    function borrowerEmailFor(book) {
      if (book.status !== "Borrowed") return "";
      const latest = store.confirmations
        .filter((c) => String(c.bookId) === String(book.id) && c.actionType === "mark-borrowed")
        .sort((a, b) => (b.confirmedAt || 0) - (a.confirmedAt || 0))[0];
      return latest?.recipientEmail || book.borrowerEmail || "";
    }

    const ACTIVITY_LABELS = { listed: "Added", requested: "Requested", waitlisted: "Waitlist joined", borrowed: "Handed over", available: "Available again" };
    // Books with no activity for this long are flagged so the organizer can
    // check the owner still has them.
    const INACTIVE_DAYS = 60;
    const DAY_MS = 24 * 60 * 60 * 1000;

    // When the book last had activity (falls back to when it was added).
    function lastActivityMs(b) {
      const ms = b.lastEventAt?.toMillis ? b.lastEventAt.toMillis() : b.lastEventAt?.seconds ? b.lastEventAt.seconds * 1000 : null;
      return b.lastEvent && ms ? ms : Number(b.createdAt) || null;
    }
    const daysSinceActivity = (b) => {
      const ms = lastActivityMs(b);
      return ms ? Math.floor((Date.now() - ms) / DAY_MS) : null;
    };
    const isInactive = (b) => (daysSinceActivity(b) ?? 0) >= INACTIVE_DAYS;

    function lastActivityCell(b) {
      const ms = lastActivityMs(b);
      const label = b.lastEvent && b.lastEventAt ? ACTIVITY_LABELS[b.lastEvent] || b.lastEvent : "Added";
      const badge = isInactive(b)
        ? `<span class="mt-1 inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#b4532f]/10 text-[#b4532f] border border-[#b4532f]/30" title="Nothing has happened with this book for ${INACTIVE_DAYS}+ days. Check with the owner that it's still available, then update or remove it.">Inactive ${daysSinceActivity(b)} days</span>`
        : "";
      return `<div class="text-[#161b26]">${esc(label)}</div><div class="text-[11px]">${fmtDate(ms)}</div>${badge}`;
    }

    function startListeners() {
      stopListeners();
      const base = ["artifacts", APP_ID, "public", "data"];

      const bind = (colName, sortField) => {
        const colRef = collection(db, ...base, colName);
        const unsub = onSnapshot(
          colRef,
          (snap) => {
            const rows = [];
            snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
            rows.sort((a, b) => (b[sortField] || b.createdAt || 0) - (a[sortField] || a.createdAt || 0));
            if (colName === "books") {
              store.shelfBooks = rows;
              mergeBookContacts();
              moveOwnerDetailsToPrivate(rows);
            } else if (colName === "book_contacts") {
              store.bookContacts = rows;
              mergeBookContacts();
            } else {
              store[colName] = rows;
            }
            loadedCols.add(colName);
            if (colName === "members") backfillMemberEmails(rows);
            if (colName === "requests" || colName === "confirmations") splitOldRequests();
            updateKPIs();
            renderTable();
          },
          (err) => {
            console.error(`Error loading ${colName}:`, err);
            showToast(`Firestore read error on ${colName}: ${err.message}`);
          }
        );
        unsubscribers.push(unsub);
      };

      bind("members", "createdAt");
      bind("books", "createdAt");
      bind("book_contacts", "updatedAt");
      bind("requests", "createdAt");
      bind("confirmations", "confirmedAt");
      bind("deletions", "deletedAt");
      bind("reports", "updatedAt");
    }

    function stopListeners() {
      unsubscribers.forEach((fn) => fn());
      unsubscribers = [];
    }

    // The deletions collection holds both deleted books (no kind) and deleted members (kind: "member").
    // Restored entries (Undo) stay for the record but leave the Deleted lists.
    const deletedBooks = () => store.deletions.filter((d) => d.kind !== "member" && !d.restoredAt);
    const deletedMembers = () => store.deletions.filter((d) => d.kind === "member" && !d.restoredAt);
    // A book whose owner is no longer an active member can't be updated from the site.
    const hasNoActiveOwner = (b) => !store.members.some((m) => (m.memberId || m.id) === b.ownerMemberId);
    const flaggedForFollowUp = (c) => c.followUpRequired !== false && (c.actionType === "checkin_flag" || Boolean(c.followUpRequired));
    const reportFor = (id) => store.reports.find((r) => String(r.id) === String(id)) || null;
    const openFollowUps = () =>
      store.confirmations.filter((c) => flaggedForFollowUp(c) && !c.followUpResolved && reportFor(c.id)?.state !== "resolved");

    function rowsFor(tab) {
      if (tab === "deletions") return deletedBooks();
      if (tab === "deletedMembers") return deletedMembers();
      if (tab === "books" && document.getElementById("inactive-filter").checked) {
        return store.books.filter(isInactive);
      }
      if (tab === "confirmations" && document.getElementById("followup-filter").checked) {
        return store.confirmations.filter(flaggedForFollowUp);
      }
      return store[tab] || [];
    }

    function updateKPIs() {
      const set = (id, v) => (document.getElementById(id).textContent = v);
      const delMembers = deletedMembers().length;
      const delBooks = deletedBooks().length;
      const followUps = openFollowUps().length;

      set("kpi-members-total", store.members.length + delMembers);
      set("kpi-members", store.members.length);
      set("kpi-members-deleted", delMembers);
      set("kpi-books-total", store.books.length + delBooks);
      set("kpi-books", store.books.length);
      set("kpi-available", store.books.filter((b) => b.status === "Available").length);
      set("kpi-books-out", store.books.filter((b) => b.status !== "Available").length);
      set("kpi-books-deleted", delBooks);
      const orphans = store.books.filter(hasNoActiveOwner).length;
      const inactive = store.books.filter(isInactive).length;
      const inactiveEl = document.getElementById("kpi-books-inactive");
      inactiveEl.textContent = inactive ? `${inactive} inactive for ${INACTIVE_DAYS}+ days →` : "";
      inactiveEl.classList.toggle("hidden", inactive === 0);
      const orphanEl = document.getElementById("kpi-books-orphaned");
      orphanEl.textContent = orphans ? `${orphans} need${orphans === 1 ? "s" : ""} attention: owner removed →` : "";
      orphanEl.classList.toggle("hidden", orphans === 0);
      set("kpi-requests", store.requests.length);
      set("kpi-confirmations", store.confirmations.length);
      set("kpi-followups", followUps);
      const fuBtn = document.getElementById("kpi-followups-btn");
      const open = followUps > 0;
      fuBtn.style.borderColor = open ? "rgba(180,83,47,.55)" : "";
      fuBtn.style.background = open ? "rgba(180,83,47,.06)" : "";
      for (const id of ["kpi-followups-label", "kpi-followups", "kpi-followups-unit", "kpi-followups-hint"]) {
        document.getElementById(id).style.color = open ? "#b4532f" : "#1e2a4a";
      }
      set("kpi-followups-hint", open ? "Click to review →" : "All clear ✓");


      renderFollowUpPanel();
      renderTestBooksPanel();
    }

    function renderFollowUpPanel() {
      const items = openFollowUps();
      document.getElementById("followup-panel").classList.toggle("hidden", items.length === 0);
      document.getElementById("followup-list").innerHTML = items.map((c) => {
        const rep = reportFor(c.id);
        const book = store.shelfBooks.find((b) => String(b.id) === String(c.bookId));
        return `
        <li class="py-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p><span class="font-semibold text-[#121a2e]">${esc(c.bookTitle)}</span> <span class="text-[#5f6577]">— shelf shows “${esc(book?.status || c.newStatus || "—")}”</span></p>
              <p class="text-[11px] text-[#5f6577] mt-0.5">Reported by ${esc(c.memberId || "—")} (${esc(c.verifiedByEmail || "no email")}) on ${fmtDate(c.confirmedAt)}</p>
            </div>
            ${rep ? adminReportProgressHtml(rep) : ""}
          </div>
          ${rep ? adminReportThreadHtml(rep) : c.followUpNote && c.followUpNote !== "Admin needs to follow up" ? `<p class="text-[11px] text-[#121a2e] mt-1">“${esc(c.followUpNote)}”</p>` : ""}
          <div class="mt-2 flex flex-wrap items-center gap-2">
            ${rep ? `<textarea data-report-text="${esc(c.id)}" rows="1" maxlength="1000" placeholder="Reply to the member and the owner…" class="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-[#e4e6ee] text-xs"></textarea>
            <button data-report-reply="${esc(c.id)}" class="bc-btn-outline px-2.5 py-1 text-[11px] font-medium cursor-pointer">Send reply</button>` : ""}
            <span class="inline-flex items-center gap-1.5">
              <select data-report-fix-status="${esc(c.id)}" class="px-2 py-1 rounded-lg border border-[#e4e6ee] text-[11px]" aria-label="Correct status">
                ${fixTargets(book?.status).map((st) => `<option value="${st}">${st}</option>`).join("")}
              </select>
              <button data-report-fix="${esc(c.id)}" data-book-id="${esc(c.bookId)}" class="bc-btn-primary px-2.5 py-1 text-[11px] font-medium cursor-pointer">Fix status &amp; close</button>
            </span>
            <button data-resolve-followup="${esc(c.id)}" class="bc-btn-outline px-2.5 py-1 text-[11px] font-medium cursor-pointer">Mark fixed</button>
          </div>
        </li>`;
      }).join("");
      // Record that the organizer has seen the message.
      for (const c of items) {
        const rep = reportFor(c.id);
        if (rep && !rep.seenByAdminAt && !adminSeenMarked.has(rep.id)) {
          adminSeenMarked.add(rep.id);
          updateDoc(reportRef(rep.id), { seenByAdminAt: serverTimestamp(), updatedAt: serverTimestamp() }).catch((err) =>
            console.warn("Could not mark the report as seen:", err?.code || err));
        }
      }
    }

    // ---------- Status message conversations ----------
    // The member who reported, the book's owner and the organizer (here).
    // See src/reportThread.ts.
    const adminSeenMarked = new Set();
    const reportRef = (id) => doc(db, "artifacts", APP_ID, "public", "data", REPORTS, String(id));
    const attrValue = (v) => String(v).replace(/["\\]/g, "\\$&");
    const WHO = { member: "Member", owner: "Owner", admin: "You (organizer)" };
    function adminReportProgressHtml(rep) {
      const p = reportProgress(rep);
      const now = p.status === "waiting" ? "Waiting for a reply" : p.status === "replied" ? `${WHO[p.lastFrom] || "Someone"} replied` : "Closed";
      return `<div class="text-[11px]"><span class="px-2 py-0.5 rounded-full bg-[#eceff6] text-[#1e2a4a]">${now}</span></div>`;
    }
    function adminReportThreadHtml(rep) {
      return `<ul class="mt-2 space-y-1.5">${(rep.messages || [])
        .map((m) => `<li class="text-[11px] ${m.from === "admin" ? "pl-6" : ""}"><span class="font-semibold text-[#121a2e]">${WHO[m.from] || m.from}</span> <span class="text-[#5f6577]">· ${fmtDate(m.at)}</span><p class="text-[#121a2e]">“${esc(m.text)}”</p></li>`)
        .join("")}</ul>`;
    }
    // Statuses the organizer can fix a book to: real moves from where it is
    // now. "Requested" is never offered (it needs a member's request).
    function fixTargets(current) {
      if (current === "Requested") return ["Available", "Borrowed"];
      if (current === "Borrowed") return ["Available"];
      return ["Borrowed"];
    }

    // A status fix that behaves like a member's change: the book's activity
    // stamp and history step, the start of a new waitlist round when it's
    // Available again, and the "available again" email to its waitlist.
    async function fixBookStatus(bookId, status) {
      const book = store.shelfBooks.find((b) => String(b.id) === String(bookId));
      const from = book?.status || "";
      const passAlong = book?.tier === "pass-along";
      const type = status === "Borrowed" ? "handed_over" : from === "Borrowed" ? (passAlong ? "passed_along" : "returned") : "available";
      const base = ["artifacts", APP_ID, "public", "data", "books", String(bookId)];
      const batch = writeBatch(db);
      batch.update(doc(db, ...base), {
        status,
        lastEvent: status === "Borrowed" ? "borrowed" : "available",
        lastEventAt: serverTimestamp(),
        ...(status === "Available" ? { availableAt: serverTimestamp() } : {})
      });
      batch.set(doc(db, ...base, "events", `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`), { type, at: serverTimestamp() });
      // Requested → Borrowed: record which request it went to (the book's live
      // request), like a member's handover. The requester then sees "With
      // you" (and "I've returned it"); a Pass Along book moves to them.
      if (from === "Requested" && status === "Borrowed") {
        const live = store.requests
          .filter((r) => String(r.bookId) === String(bookId) && r.type !== "Waitlist" && !r.cancelledAt)
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
        if (live && store.bookContacts.some((c) => String(c.id) === String(bookId))) {
          batch.update(doc(db, "artifacts", APP_ID, "public", "data", "book_contacts", String(bookId)), { handoverRequestId: live.id, updatedAt: Date.now() });
        }
      }
      await batch.commit();
      if (status === "Available") await emailWaitlistAsAdmin(bookId);
    }

    // The mail helper emails the book's waitlist (it checks this is the
    // organizer and that the book just became Available), if the
    // "Book available again" switch is on for this site.
    async function emailWaitlistAsAdmin(bookId) {
      const url = import.meta.env.VITE_MAIL_HELPER_URL || "";
      if (!url || !auth.currentUser) return;
      try {
        const sw = await getDoc(doc(db, "artifacts", APP_ID, "public", "data", ...EMAIL_SWITCHES_DOC));
        const saved = sw.exists() ? sw.data().helper_available : undefined;
        if (!(typeof saved === "boolean" ? saved : defaultSwitch("helper_available", DB_ENV))) return;
        const idToken = await auth.currentUser.getIdToken();
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ action: "available_admin", idToken, bookId: String(bookId) })
        });
        const out = await res.json().catch(() => ({}));
        if (out?.ok && out.sent) showToast(`Emailed ${out.sent} member(s) on the waitlist.`);
      } catch (err) {
        console.warn("Waitlist email failed:", err);
      }
    }

    async function closeReport(id, changes = {}) {
      const rep = reportFor(id);
      const writes = [
        updateDoc(doc(db, "artifacts", APP_ID, "public", "data", "confirmations", id), {
          followUpResolved: true,
          resolvedAt: Date.now(),
          resolvedBy: ADMIN_EMAIL
        })
      ];
      if (rep && rep.state !== "resolved") {
        writes.push(updateDoc(reportRef(id), { state: "resolved", resolvedAt: serverTimestamp(), resolvedBy: "admin", updatedAt: serverTimestamp(), ...changes }));
      }
      await Promise.all(writes);
    }
    document.addEventListener("click", async (e) => {
      const replyBtn = e.target.closest("[data-report-reply]");
      const fixBtn = e.target.closest("[data-report-fix]");
      if (!replyBtn && !fixBtn) return;
      const btn = replyBtn || fixBtn;
      btn.disabled = true;
      try {
        if (replyBtn) {
          const id = replyBtn.dataset.reportReply;
          const box = document.querySelector(`[data-report-text="${attrValue(id)}"]`);
          const text = (box?.value || "").trim().slice(0, 1000);
          if (!text) {
            btn.disabled = false;
            return showToast("Write a reply first.");
          }
          await updateDoc(reportRef(id), { messages: arrayUnion({ from: "admin", text, at: Date.now() }), updatedAt: serverTimestamp() });
          showToast("Reply sent. The member and the owner will see it on My page.");
        } else {
          // Fix the book's status, then close the conversation: the member and
          // the owner each get a notification on My page.
          const id = fixBtn.dataset.reportFix;
          const select = document.querySelector(`[data-report-fix-status="${attrValue(id)}"]`);
          const status = select?.value || "Available";
          await fixBookStatus(fixBtn.dataset.bookId, status);
          // The member and the owner see "The organizer changed the status
          // to …" in their own language (from fixedStatus), so no extra message.
          await closeReport(id, { fixedStatus: status });
          showToast(`Status fixed to ${status} and the report closed. The member and the owner have been notified.`);
        }
      } catch (err) {
        btn.disabled = false;
        showToast(`Failed: ${err.message}`);
      }
    });

    // ---------- Search ----------
    // The search box matches any value in a record (Member ID, email, name,
    // title, status, note, date as 2026-12-07...), not the field names. Every
    // word typed must appear. While searching, each tab shows "matches/total",
    // and an empty tab points to the tabs that do have matches.
    const SEARCH_TABS = [
      ["members", "count-members", "Members"],
      ["books", "count-books", "Books"],
      ["requests", "count-requests", "Requests"],
      ["confirmations", "count-confirmations", "Status Updates"],
      ["deletions", "count-deletions", "Deleted Books"],
      ["deletedMembers", "count-deleted-members", "Deleted Members"]
    ];
    const searchTerms = () =>
      (document.getElementById("admin-search").value || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    const rowTextCache = new WeakMap();
    function rowText(row) {
      if (rowTextCache.has(row)) return rowTextCache.get(row);
      const parts = [];
      const walk = (v) => {
        if (v == null || v === "") return;
        if (typeof v === "object") {
          if (typeof v.toDate === "function") return parts.push(v.toDate().toISOString().slice(0, 10));
          return Object.values(v).forEach(walk);
        }
        // Millisecond times (e.g. 1796280526079) also match as a date.
        if (typeof v === "number" && v > 1e12 && v < 1e13) parts.push(new Date(v).toISOString().slice(0, 10));
        parts.push(String(v));
      };
      walk(row);
      const text = parts.join(" \u0001 ").toLowerCase();
      rowTextCache.set(row, text);
      return text;
    }
    const rowMatches = (row, terms) => terms.every((t) => rowText(row).includes(t));

    function updateTabCounts() {
      const terms = searchTerms();
      const elsewhere = [];
      for (const [tab, countId, label] of SEARCH_TABS) {
        const rows = rowsFor(tab);
        const el = document.getElementById(countId);
        if (!terms.length) {
          el.textContent = rows.length;
          el.classList.remove("has-match", "no-match");
          continue;
        }
        const n = rows.filter((r) => rowMatches(r, terms)).length;
        el.textContent = `${n}/${rows.length}`;
        el.classList.toggle("has-match", n > 0);
        el.classList.toggle("no-match", n === 0);
        if (n && tab !== activeTab) elsewhere.push([tab, label, n]);
      }
      const empty = document.getElementById("table-empty");
      if (!terms.length) {
        empty.textContent = "No records in this view yet.";
      } else if (elsewhere.length) {
        empty.innerHTML = `No match in this tab. Found in: ${elsewhere
          .map(([tab, label, n]) => `<button type="button" class="search-jump" data-jump-tab="${tab}">${esc(label)} (${n})</button>`)
          .join(" ")}`;
      } else {
        empty.textContent = "No match in any tab.";
      }
    }
    document.getElementById("table-empty").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-jump-tab]");
      if (btn) switchTab(btn.dataset.jumpTab);
    });

    function renderTable() {
      const terms = searchTerms();
      updateTabCounts();
      const head = document.getElementById("table-head");
      const body = document.getElementById("table-body");
      const empty = document.getElementById("table-empty");

      const filterRows = (rows) => {
        if (!terms.length) return rows;
        return rows.filter((r) => rowMatches(r, terms));
      };

      if (activeTab === "members") {
        head.innerHTML = `
          <tr>
            <th class="py-3 px-4">Member ID</th>
            <th class="py-3 px-4">Name</th>
            <th class="py-3 px-4">Email & Phone</th>
            <th class="py-3 px-4">City</th>
            <th class="py-3 px-4">Vouch / Book Idea</th>
            <th class="py-3 px-4">Welcome Email</th>
            <th class="py-3 px-4">Joined</th>
            <th class="py-3 px-4 text-right">Actions</th>
          </tr>`;
        const rows = filterRows(store.members);
        empty.classList.toggle("hidden", rows.length > 0);
        body.innerHTML = rows.map((m) => `
          <tr class="hover:bg-[#f6f7fa]/70">
            <td class="py-3 px-4 font-semibold text-[#1e2a4a] whitespace-nowrap">${esc(m.memberId || m.id)}</td>
            <td class="py-3 px-4 font-medium">${esc(m.name)}</td>
            <td class="py-3 px-4">
              <div>${esc(m.email)}</div>
              <div class="text-[11px] text-[#5f6577]">${esc(m.phone || "")}</div>
            </td>
            <td class="py-3 px-4">${esc(m.city)}</td>
            <td class="py-3 px-4 max-w-xs">
              <div>${esc(m.vouch)}</div>
              ${m.bookIdea ? `<div class="text-[11px] text-[#5f6577] mt-0.5">Books: ${esc(m.bookIdea)}</div>` : ""}
            </td>
            <td class="py-3 px-4 whitespace-nowrap">${emailStatusBadge(m.welcomeEmailSent, m.welcomeEmailError)}</td>
            <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${fmtDate(m.createdAt)}</td>
            <td class="py-3 px-4 text-right whitespace-nowrap">
              <button data-edit="member" data-id="${esc(m.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Edit</button>
              <button data-delete-member="${esc(m.id)}" class="ml-3 text-[#b4532f] hover:underline cursor-pointer">Delete</button>
            </td>
          </tr>
        `).join("");
      } else if (activeTab === "books") {
        head.innerHTML = `
          <tr>
            <th class="py-3 px-4">Book</th>
            <th class="py-3 px-4">Tier</th>
            <th class="py-3 px-4">Owner</th>
            <th class="py-3 px-4">City</th>
            <th class="py-3 px-4">Status</th>
            <th class="py-3 px-4">Borrower Email</th>
            <th class="py-3 px-4">Last Activity</th>
            <th class="py-3 px-4 text-right">Actions</th>
          </tr>`;
        const rows = filterRows(store.books);
        empty.classList.toggle("hidden", rows.length > 0);
        body.innerHTML = rows.map((b) => `
          <tr class="hover:bg-[#f6f7fa]/70">
            <td class="py-3 px-4">
              <div class="font-medium text-[#121a2e]">${esc(b.title)}</div>
              <div class="text-[11px] text-[#5f6577]">by ${esc(b.author)}</div>
            </td>
            <td class="py-3 px-4 whitespace-nowrap">${b.tier === "pass-along" ? "Pass Along" : "Lend · 30d"}</td>
            <td class="py-3 px-4">
              <div>${esc(b.owner)} <span class="text-[11px] text-[#5f6577]">(${esc(b.ownerMemberId || "")})</span>
                ${b.tier === "pass-along" && b.status === "Borrowed" && b.handoverRequestId ? `<span class="ml-1 inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#e0a526]/15 text-[#8a5a00] border border-[#e0a526]/40" title="Handed over, but the reader hasn't opened the site since, so the book is still listed under the previous holder. It moves to the reader as soon as they sign in; their waitlist alerts already go to the reader.">Passed to reader · not yet picked up</span>` : ""}
                ${hasNoActiveOwner(b) ? `<span class="ml-1 inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#b4532f]/10 text-[#b4532f] border border-[#b4532f]/30" title="This owner is no longer a member, so nobody can update this book from the site. Change its status here or delete it.">Owner removed</span>` : ""}</div>
              <div class="text-[11px] text-[#5f6577]">${esc(b.ownerEmail)}</div>
            </td>
            <td class="py-3 px-4">${esc(b.city)}</td>
            <td class="py-3 px-4 whitespace-nowrap">
              <select data-book-id="${esc(b.id)}" class="book-status-select px-2.5 py-1 rounded-lg border border-[#e4e6ee] bg-[#ffffff] text-xs">
                <option value="Available" ${b.status === "Available" ? "selected" : ""}>Available</option>
                <option value="Requested" ${b.status === "Requested" ? "selected" : ""}>Requested</option>
                <option value="Borrowed" ${b.status === "Borrowed" ? "selected" : ""}>Borrowed</option>
              </select>
            </td>
            <td class="py-3 px-4 text-[#5f6577]">${esc(borrowerEmailFor(b) || "—")}</td>
            <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${lastActivityCell(b)}</td>
            <td class="py-3 px-4 text-right whitespace-nowrap">
              <button data-edit="book" data-id="${esc(b.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Edit</button>
              <button data-delete-book="${esc(b.id)}" class="ml-3 text-[#b4532f] hover:underline cursor-pointer">Delete</button>
            </td>
          </tr>
        `).join("");
      } else if (activeTab === "requests") {
        head.innerHTML = `
          <tr>
            <th class="py-3 px-4">Type</th>
            <th class="py-3 px-4">Book</th>
            <th class="py-3 px-4">Requester</th>
            <th class="py-3 px-4">Handoff & Station</th>
            <th class="py-3 px-4">Owner</th>
            <th class="py-3 px-4">Request Email</th>
            <th class="py-3 px-4">Requested At</th>
            <th class="py-3 px-4 text-right">Actions</th>
          </tr>`;
        const rows = filterRows(store.requests);
        empty.classList.toggle("hidden", rows.length > 0);
        body.innerHTML = rows.map((r) => `
          <tr class="hover:bg-[#f6f7fa]/70">
            <td class="py-3 px-4 whitespace-nowrap font-medium text-[#1e2a4a]">${esc(r.type || "Request")}${r.cancelledAt ? `<div class="text-[11px] font-normal text-[#b4532f]">${r.type === "Waitlist" ? "Left waitlist" : "Cancelled"} ${esc(fmtDate(r.cancelledAt))}</div>` : ""}</td>
            <td class="py-3 px-4 font-medium">${esc(r.bookTitle)}</td>
            <td class="py-3 px-4">
              <div>${esc(r.requesterName)}</div>
              <div class="text-[11px] text-[#5f6577]">${esc(r.requesterContact)}</div>
            </td>
            <td class="py-3 px-4">
              <div>${esc(r.handoff)}</div>
              <div class="text-[11px] text-[#5f6577]">${esc(r.station)}</div>
            </td>
            <td class="py-3 px-4">
              <div>${esc(r.owner)}</div>
              <div class="text-[11px] text-[#5f6577]">${esc(r.ownerEmail)}</div>
            </td>
            <td class="py-3 px-4 whitespace-nowrap">${emailStatusBadge(r.requestEmailSent, r.requestEmailError)}</td>
            <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${fmtDate(r.createdAt)}</td>
            <td class="py-3 px-4 text-right whitespace-nowrap">
              <button data-edit="request" data-id="${esc(r.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Edit</button>
              <button data-delete-request="${esc(r.id)}" class="ml-3 text-[#b4532f] hover:underline cursor-pointer">Delete</button>
            </td>
          </tr>
        `).join("");
      } else if (activeTab === "confirmations") {
        head.innerHTML = `
          <tr>
            <th class="py-3 px-4">Book</th>
            <th class="py-3 px-4">New Status</th>
            <th class="py-3 px-4">Verified By</th>
            <th class="py-3 px-4">Member ID</th>
            <th class="py-3 px-4">Recipient Email</th>
            <th class="py-3 px-4">Follow Up</th>
            <th class="py-3 px-4">Confirmed At</th>
            <th class="py-3 px-4 text-right">Actions</th>
          </tr>`;
        const rows = filterRows(rowsFor("confirmations"));
        empty.classList.toggle("hidden", rows.length > 0);
        body.innerHTML = rows.map((c) => {
          const followUpCell = !flaggedForFollowUp(c)
            ? `<span class="text-[#5f6577]">—</span>`
            : c.followUpResolved
            ? `<span class="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#1e2a4a]/10 text-[#1e2a4a] border border-[#1e2a4a]/25" title="Resolved ${esc(fmtDate(c.resolvedAt))}">Resolved</span>`
            : `<span class="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#b4532f]/12 text-[#b4532f] border border-[#b4532f]/30">Follow up</span>
               <button data-resolve-followup="${esc(c.id)}" class="ml-1.5 text-[11px] text-[#1e2a4a] hover:underline cursor-pointer">Resolve</button>`;
          return `
          <tr class="hover:bg-[#f6f7fa]/70">
            <td class="py-3 px-4 font-medium">${esc(c.bookTitle)}</td>
            <td class="py-3 px-4 whitespace-nowrap font-semibold text-[#1e2a4a]">${esc(c.newStatus)}</td>
            <td class="py-3 px-4">${esc(c.verifiedByEmail)}</td>
            <td class="py-3 px-4 whitespace-nowrap">${esc(c.memberId)}</td>
            <td class="py-3 px-4 text-[#5f6577]">${esc(c.recipientEmail || "—")}</td>
            <td class="py-3 px-4 whitespace-nowrap">${followUpCell}</td>
            <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${fmtDate(c.confirmedAt)}</td>
            <td class="py-3 px-4 text-right whitespace-nowrap">
              <button data-edit="confirmation" data-id="${esc(c.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Edit</button>
              <button data-delete-confirmation="${esc(c.id)}" class="ml-3 text-[#b4532f] hover:underline cursor-pointer">Delete</button>
            </td>
          </tr>`;
        }).join("");
      } else if (activeTab === "deletions") {
        head.innerHTML = `
          <tr>
            <th class="py-3 px-4">Book</th>
            <th class="py-3 px-4">Tier</th>
            <th class="py-3 px-4">Owner</th>
            <th class="py-3 px-4">Last Status</th>
            <th class="py-3 px-4">Deleted At</th>
            <th class="py-3 px-4 text-right">Actions</th>
          </tr>`;
        const rows = filterRows(rowsFor("deletions"));
        empty.classList.toggle("hidden", rows.length > 0);
        body.innerHTML = rows.map((d) => `
          <tr class="hover:bg-[#f6f7fa]/70">
            <td class="py-3 px-4">
              <div class="font-medium text-[#121a2e]">${esc(d.title)}</div>
              <div class="text-[11px] text-[#5f6577]">by ${esc(d.author || "—")}</div>
            </td>
            <td class="py-3 px-4 whitespace-nowrap">${d.tier === "pass-along" ? "Pass Along" : "Lend · 30d"}</td>
            <td class="py-3 px-4">
              <div>${esc(d.owner || "—")} <span class="text-[11px] text-[#5f6577]">(${esc(d.ownerMemberId || "")})</span></div>
              <div class="text-[11px] text-[#5f6577]">${esc(d.ownerEmail || "")}</div>
            </td>
            <td class="py-3 px-4 whitespace-nowrap">${esc(d.lastStatus || "—")}</td>
            <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${fmtDate(d.deletedAtServer || d.deletedAt)}
              <div class="text-[11px]">${d.deletedVia === "My page" ? "By the owner on My page" : esc(d.deletedVia || "")}</div></td>
            <td class="py-3 px-4 text-right whitespace-nowrap"><button data-undo-book="${esc(d.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Undo</button></td>
          </tr>
        `).join("");
      } else if (activeTab === "deletedMembers") {
        head.innerHTML = `
          <tr>
            <th class="py-3 px-4">Member ID</th>
            <th class="py-3 px-4">Name</th>
            <th class="py-3 px-4">Email</th>
            <th class="py-3 px-4">City</th>
            <th class="py-3 px-4">Joined</th>
            <th class="py-3 px-4">Deleted At</th>
            <th class="py-3 px-4 text-right">Actions</th>
          </tr>`;
        const rows = filterRows(rowsFor("deletedMembers"));
        empty.classList.toggle("hidden", rows.length > 0);
        body.innerHTML = rows.map((d) => `
          <tr class="hover:bg-[#f6f7fa]/70">
            <td class="py-3 px-4 font-semibold text-[#1e2a4a] whitespace-nowrap">${esc(d.memberId)}</td>
            <td class="py-3 px-4 font-medium">${esc(d.name || "—")}</td>
            <td class="py-3 px-4">${esc(d.email || "—")}</td>
            <td class="py-3 px-4">${esc(d.city || "—")}</td>
            <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${d.joinedAt ? fmtDate(d.joinedAt) : "—"}</td>
            <td class="py-3 px-4 text-[#5f6577] whitespace-nowrap">${fmtDate(d.deletedAt)}</td>
            <td class="py-3 px-4 text-right whitespace-nowrap"><button data-undo-member="${esc(d.id)}" class="text-[#1e2a4a] hover:underline cursor-pointer">Undo</button></td>
          </tr>
        `).join("");
      }
    }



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

    document.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-resolve-followup]");
      if (!btn) return;
      btn.disabled = true;
      try {
        await closeReport(btn.dataset.resolveFollowup);
        showToast("Marked fixed. The member and the owner will see it on My page.");
      } catch (err) {
        btn.disabled = false;
        showToast(`Failed to resolve follow-up: ${err.message}`);
      }
    });

    const TAB_DESCRIPTIONS = {
      members: "Everyone currently in the circle. Deleting a member removes their ID and lets their email join again.",
      books: "Books on the public shelf. Change a book's status or remove a listing. Books with no activity for 60+ days are marked Inactive.",
      requests: "Borrow requests and waitlist entries sent by members.",
      confirmations: "Status updates from members: handoffs, returns and check-in flags that need follow-up.",
      deletions: "Books removed from the shelf by the organizer, newest first.",
      deletedMembers: "Members removed by the organizer, newest first. Their email can be used to join again."
    };

    function switchTab(tab) {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
      activeTab = tab;
      const wrap = document.getElementById("followup-filter-wrap");
      wrap.classList.toggle("hidden", tab !== "confirmations");
      wrap.classList.toggle("flex", tab === "confirmations");
      const inactiveWrap = document.getElementById("inactive-filter-wrap");
      inactiveWrap.classList.toggle("hidden", tab !== "books");
      inactiveWrap.classList.toggle("flex", tab === "books");
      document.getElementById("tab-description").textContent = TAB_DESCRIPTIONS[tab] || "";
      renderTable();
    }

    document.getElementById("kpi-followups-btn").addEventListener("click", () => {
      document.getElementById("followup-filter").checked = true;
      switchTab("confirmations");
      document.getElementById("tab-description").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    document.getElementById("followup-filter").addEventListener("change", renderTable);
    document.getElementById("inactive-filter").addEventListener("change", renderTable);
    document.getElementById("kpi-books-inactive").addEventListener("click", () => {
      document.getElementById("admin-search").value = "";
      document.getElementById("inactive-filter").checked = true;
      switchTab("books");
      document.getElementById("tab-description").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    document.getElementById("kpi-books-orphaned").addEventListener("click", () => {
      document.getElementById("admin-search").value = "";
      document.getElementById("inactive-filter").checked = false;
      switchTab("books");
      document.getElementById("tab-description").scrollIntoView({ behavior: "smooth", block: "start" });
    });

    // Full reload like a hard refresh: a unique ?r= makes the browser fetch the
    // latest page instead of a cached copy (assets are content-hashed, so they
    // update with it). Sign-in is kept, and the member record repair runs again.
    document.getElementById("refresh-btn").addEventListener("click", () => {
      document.getElementById("refresh-icon").classList.add("animate-spin");
      const url = new URL(window.location.href);
      url.searchParams.set("r", String(Date.now()));
      window.location.replace(url.toString());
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

    // ---------- Test books ----------
    // Fill the shelf with clearly marked books (ID "test-…", title "[TEST] …",
    // isTest) under chosen members, to see how the shelf and My page look
    // with many books. Nothing here sends an email. "Remove all test books"
    // deletes them with everything that points at them (owner records,
    // history, requests, status updates and Deleted Books entries), without
    // logging them as deleted.
    const TEST_TITLES = [
      ["The Remains of the Day", "Kazuo Ishiguro"], ["Norwegian Wood", "Haruki Murakami"],
      ["Klara and the Sun", "Kazuo Ishiguro"], ["Convenience Store Woman", "Sayaka Murata"],
      ["Before the Coffee Gets Cold", "Toshikazu Kawaguchi"], ["The Midnight Library", "Matt Haig"],
      ["Pachinko", "Min Jin Lee"], ["Educated", "Tara Westover"], ["Sapiens", "Yuval Noah Harari"],
      ["The Housekeeper and the Professor", "Yoko Ogawa"], ["Tomorrow, and Tomorrow, and Tomorrow", "Gabrielle Zevin"],
      ["A Very Long Title About Tea, Trains and the Quiet Towns Along the Sea of Japan", "Test Author"]
    ];
    const isTestBookId = (id) => String(id || "").startsWith("test-");
    const testBooks = () => store.shelfBooks.filter((b) => b.isTest === true || isTestBookId(b.id));
    let testPicked = null; // Member IDs chosen in the Members dropdown
    let testBusy = false;

    function renderTestBooksPanel() {
      document.getElementById("testbooks-count").textContent = testBooks().length;
      const members = store.members.filter((m) => m.email);
      const ids = members.map((m) => m.memberId || m.id);
      if (!testPicked) testPicked = new Set(ids.slice(0, 1));
      for (const id of [...testPicked]) if (!ids.includes(id)) testPicked.delete(id);
      const list = document.getElementById("testbooks-member-list");
      const allOn = members.length > 0 && ids.every((id) => testPicked.has(id));
      list.innerHTML = members.length
        ? `<label class="ms-drop-item ms-drop-all"><input type="checkbox" data-test-member-all${allOn ? " checked" : ""} /> Select all (${members.length})</label>` +
          members.map((m) => {
            const id = m.memberId || m.id;
            return `<label class="ms-drop-item"><input type="checkbox" data-test-member="${esc(id)}"${testPicked.has(id) ? " checked" : ""} /> ${esc(m.name || id)} <span class="text-[#5f6577]">(${esc(id)})</span></label>`;
          }).join("")
        : `<p class="ms-drop-item text-[#5f6577]">No members yet.</p>`;
      const names = members.filter((m) => testPicked.has(m.memberId || m.id)).map((m) => m.name || m.memberId || m.id);
      document.getElementById("testbooks-member-summary").textContent =
        !names.length ? "Choose members" : allOn && names.length > 2 ? `All members (${names.length})` : names.length > 3 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ");
      document.getElementById("testbooks-add").disabled = testBusy || !members.length;
      document.getElementById("testbooks-remove").disabled = testBusy || testBooks().length === 0;
    }

    function setTestStatus(msg) {
      document.getElementById("testbooks-status").textContent = msg;
    }

    // Members dropdown: tick any number of members (or Select all).
    document.getElementById("testbooks-member-list").addEventListener("change", (e) => {
      testPicked = testPicked || new Set();
      if (e.target.matches("[data-test-member-all]")) {
        const ids = store.members.filter((m) => m.email).map((m) => m.memberId || m.id);
        testPicked = new Set(e.target.checked ? ids : []);
      } else if (e.target.matches("[data-test-member]")) {
        if (e.target.checked) testPicked.add(e.target.dataset.testMember);
        else testPicked.delete(e.target.dataset.testMember);
      }
      renderTestBooksPanel();
    });
    // Close the dropdown when clicking elsewhere.
    document.addEventListener("click", (e) => {
      const drop = document.getElementById("testbooks-member");
      if (drop?.open && !drop.contains(e.target)) drop.open = false;
    });

    async function addTestBooks() {
      const perMember = Math.max(1, Math.min(50, Number(document.getElementById("testbooks-n").value) || 0));
      const members = store.members.filter((m) => m.email && testPicked?.has(m.memberId || m.id));
      if (!members.length) return setTestStatus("Choose at least one member first.");
      if (!confirm(`Add ${perMember * members.length} test books (${perMember} each for ${members.map((m) => m.name || m.memberId || m.id).join(", ")})? They show on the public shelf until you remove them.`)) return;
      testBusy = true;
      renderTestBooksPanel();
      const base = ["artifacts", APP_ID, "public", "data"];
      const run = Date.now();
      let added = 0;
      // Each member gets titles they don't list yet (a second copy from
      // another member is fine, like on the site).
      const ownerOf = new Map(store.bookContacts.map((c) => [String(c.id), String(c.ownerMemberId || "").toUpperCase()]));
      try {
        for (const [mi, m] of members.entries()) {
          const memberId = m.memberId || m.id;
          const batch = writeBatch(db);
          let inBatch = 0;
          const mine = store.shelfBooks.filter((b) => ownerOf.get(String(b.id)) === String(memberId).toUpperCase());
          // Start each member at a different title, so the shelf gets a mix
          // (copies of the same book still happen once titles wrap round).
          const shift = (mi * perMember) % TEST_TITLES.length;
          const rotated = [...TEST_TITLES.slice(shift), ...TEST_TITLES.slice(0, shift)];
          const free = rotated.filter(([title, author]) => !findDuplicate(mine, title, author));
          let next = 0;
          for (let i = 0; i < perMember; i++) {
            const n = i * members.length + mi; // interleave members on the shelf
            if (next >= free.length) break; // no unused titles left
            inBatch++;
            const [title, author] = free[next++];
            const tier = n % 3 === 0 ? "pass-along" : "lend";
            const id = `test-${run}-${String(n + 1).padStart(3, "0")}`;
            batch.set(doc(db, ...base, "books", id), {
              id,
              title: `[TEST] ${title}`,
              author,
              tier,
              genre: tier === "pass-along" ? "Pass Along" : "Lend · 30d",
              city: m.city || "Tokyo",
              owner: m.name || memberId,
              status: "Available",
              coverBg: "",
              note: "Test book for checking the shelf layout.",
              isTest: true,
              createdAt: run - n * 1000,
              lastEvent: "listed",
              lastEventAt: serverTimestamp()
            });
            batch.set(doc(db, ...base, "book_contacts", id), {
              ownerMemberId: memberId,
              ownerEmail: String(m.email).trim().toLowerCase(),
              updatedAt: run
            });
            batch.set(doc(db, ...base, "books", id, "events", `listed-${id}`), { type: "listed", at: serverTimestamp() });
          }
          if (!inBatch) break;
          await batch.commit();
          added += inBatch;
          setTestStatus(`Added ${added} of ${perMember * members.length}…`);
        }
        const asked = perMember * members.length;
        setTestStatus(
          added < asked
            ? `Added ${added} of ${asked} test books: those members already list every test title. No emails were sent.`
            : `Added ${added} test books. No emails were sent.`
        );
        showToast(`Added ${added} test books.`);
      } catch (err) {
        console.error("Add test books error:", err);
        setTestStatus(`Stopped after ${added} books: ${err.message}. If it says "permission", publish the latest Firestore rules first.`);
      } finally {
        testBusy = false;
        renderTestBooksPanel();
      }
    }

    async function commitDeletes(refs) {
      for (let i = 0; i < refs.length; i += 400) {
        const batch = writeBatch(db);
        refs.slice(i, i + 400).forEach((r) => batch.delete(r));
        await batch.commit();
      }
    }

    async function removeTestBooks() {
      const list = testBooks();
      if (!list.length) return setTestStatus("There are no test books.");
      if (!confirm(`Remove all ${list.length} test books, with their history, requests and status updates? Real books are not touched.`)) return;
      testBusy = true;
      renderTestBooksPanel();
      const base = ["artifacts", APP_ID, "public", "data"];
      try {
        const ids = new Set(list.map((b) => String(b.id)));
        const isTestRow = (r) => ids.has(String(r.bookId)) || isTestBookId(r.bookId);
        const refs = [];
        for (const id of ids) {
          const events = await getDocs(collection(db, ...base, "books", id, "events"));
          events.forEach((d) => refs.push(d.ref));
          refs.push(doc(db, ...base, "book_contacts", id));
          refs.push(doc(db, ...base, "request_cancels", id));
          refs.push(doc(db, ...base, "books", id));
        }
        for (const col of ["requests", "confirmations", "deletions"]) {
          store[col].filter(isTestRow).forEach((r) => refs.push(doc(db, ...base, col, r.id)));
        }
        // Each request's owner view and email record share its ID.
        for (const r of store.requests.filter(isTestRow)) {
          refs.push(doc(db, ...base, "owner_requests", r.id));
          refs.push(doc(db, ...base, "request_contacts", r.id));
        }
        for (const c of store.confirmations.filter(isTestRow)) refs.push(doc(db, ...base, "checkin_notes", c.id));
        setTestStatus(`Removing ${list.length} test books…`);
        await commitDeletes(refs);
        setTestStatus(`Removed ${list.length} test books.`);
        showToast(`Removed ${list.length} test books.`);
      } catch (err) {
        console.error("Remove test books error:", err);
        setTestStatus(`Remove stopped: ${err.message}. Press the button again to finish.`);
      } finally {
        testBusy = false;
        renderTestBooksPanel();
      }
    }

    // ---------- Clear test database (Test only) ----------
    // Every collection of the site's data; books also have their history.
    // The rules allow this only to the organizer on the test project.
    const TEST_COLLECTIONS = [
      "books", "book_contacts", "members", "member_directory", "member_emails", "member_sessions",
      "requests", "owner_requests", "request_contacts", "request_cancels", "confirmations",
      "checkin_notes", "my_reports", "reports", "report_marks", "waitlist_marks", "favorites",
      "deletions", "chats", "mail_log", "meta"
    ];
    const KEEP_DOCS = new Set(["meta/" + EMAIL_SWITCHES_DOC[1]]); // the Email switches stay
    const clearPanel = document.getElementById("cleartest-panel");
    if (DB_ENV === "test" && clearPanel) {
      clearPanel.classList.remove("hidden");
      clearPanel.classList.add("inline-flex");
    }
    async function clearTestDatabase() {
      if (DB_ENV !== "test") return;
      const statusEl = document.getElementById("cleartest-status");
      const say = (msg) => { if (statusEl) statusEl.textContent = msg; };
      const typed = prompt("This deletes EVERYTHING in the TEST database (books, members, requests, conversations, logins, logs). Email switches are kept. Production is not touched.\n\nType CLEAR to continue.");
      if (String(typed || "").trim().toUpperCase() !== "CLEAR") return say("Nothing deleted.");
      const btn = document.getElementById("cleartest-btn");
      if (btn) btn.disabled = true;
      const base = ["artifacts", APP_ID, "public", "data"];
      try {
        const refs = [];
        for (const col of TEST_COLLECTIONS) {
          say(`Reading ${col}…`);
          const snap = await getDocs(collection(db, ...base, col));
          const docs = [];
          snap.forEach((d) => docs.push(d));
          for (const d of docs) {
            if (KEEP_DOCS.has(`${col}/${d.id}`)) continue;
            if (col === "books") {
              const events = await getDocs(collection(db, ...base, "books", d.id, "events"));
              events.forEach((e) => refs.push(doc(db, ...base, "books", d.id, "events", e.id)));
            }
            refs.push(doc(db, ...base, col, d.id));
          }
        }
        say(`Deleting ${refs.length} records…`);
        await commitDeletes(refs);
        say(`Cleared the test database (${refs.length} records). Reloading…`);
        showToast(`Cleared the test database: ${refs.length} records.`);
        setTimeout(() => location.reload(), 1200);
      } catch (err) {
        console.error("Clear test database error:", err);
        say(`Stopped: ${err.message}. Press the button again to finish.`);
        if (btn) btn.disabled = false;
      }
    }
    document.getElementById("cleartest-btn")?.addEventListener("click", (e) => {
      e.preventDefault();
      clearTestDatabase();
    });

    document.getElementById("testbooks-add").addEventListener("click", addTestBooks);
    document.getElementById("testbooks-remove").addEventListener("click", removeTestBooks);

    // Remove a book from the shelf and record it in Deleted Books.
    // Strip the id the listeners add to each row.
    const fieldsOf = (row) => {
      if (!row) return null;
      const { id, ...rest } = row;
      void id;
      return rest;
    };

    async function deleteBookWithLog(bookObj, via = "Admin Dashboard") {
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
    const ref = (...segs) => doc(db, "artifacts", APP_ID, "public", "data", ...segs);
    const EDIT_FIELDS = {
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
    const recordFor = (kind, id) => {
      const list = { member: store.members, book: store.shelfBooks, request: store.requests, confirmation: store.confirmations }[kind] || [];
      return list.find((x) => String(x.id) === String(id)) || null;
    };
    let editing = null; // { kind, id }

    function openEdit(kind, id) {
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
    function closeEdit() {
      const dlg = document.getElementById("admin-edit-dialog");
      if (dlg.close) dlg.close();
      else dlg.removeAttribute("open");
      editing = null;
    }

    async function saveEdit() {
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
    async function deleteRequest(id) {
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
    async function deleteConfirmation(id) {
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
    async function undoDeletedBook(delId) {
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
    async function undoDeletedMember(delId) {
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

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    document.getElementById("admin-search").addEventListener("input", renderTable);
    document.getElementById("admin-search").addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.target.value = ""; renderTable(); }
    });

    document.getElementById("export-csv-btn").addEventListener("click", () => {
      const rows = rowsFor(activeTab);
      if (!rows.length) {
        showToast("Nothing to export in this tab.");
        return;
      }
      const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
      const csv = [
        headers.join(","),
        ...rows.map((r) =>
          headers.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")
        )
      ].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `book-and-chai-${activeTab}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById("signin-btn").addEventListener("click", async () => {
      const errBox = document.getElementById("gate-error");
      errBox.classList.add("hidden");
      try {
        await signInWithPopup(auth, provider);
      } catch (err) {
        errBox.textContent = err.message || "Google sign-in failed.";
        errBox.classList.remove("hidden");
      }
    });

    document.getElementById("signout-btn").addEventListener("click", () => signOut(auth));

    const emailSwitches = setupEmailSwitches({ dbEnv: DB_ENV, db, auth, provider, adminEmail: ADMIN_EMAIL, appId: APP_ID, esc });

    onAuthStateChanged(auth, async (user) => {
      const gate = document.getElementById("gate-screen");
      const dash = document.getElementById("dashboard");
      const controls = document.getElementById("auth-controls");
      const errBox = document.getElementById("gate-error");

      if (!user) {
        stopListeners();
        emailSwitches.stop();
        gate.classList.remove("hidden");
        dash.classList.add("hidden");
        controls.classList.add("hidden");
        return;
      }

      if ((user.email || "").toLowerCase() !== ADMIN_EMAIL) {
        await signOut(auth);
        errBox.textContent = `Access denied for ${user.email || "this account"}. Please sign in with ${ADMIN_EMAIL}.`;
        errBox.classList.remove("hidden");
        return;
      }

      document.getElementById("admin-email-badge").textContent = user.email;
      gate.classList.add("hidden");
      dash.classList.remove("hidden");
      controls.classList.remove("hidden");
      switchTab(activeTab);
      startListeners();
      emailSwitches.start();
    });
